"""Órdenes de FFmpeg para exportar, siempre como lista de argumentos, y comprobación del resultado."""
from __future__ import annotations

import asyncio
import logging
import subprocess
from pathlib import Path
from typing import Callable

from ..errores import Cancelado, ErrorUsuario
from ..medios.sondear import MARCA_IA, SEGURO, finales, sondear
from ..medios.verificar import BIN, _correr
from .plan import FORMATOS, Elemento, Plan, filtros, filtros_de_copia

log = logging.getLogger("videoforja.exportar")
NOMBRES = dict(nvenc="NVIDIA", amf="AMD", qsv="Intel")
GPU = {"nvenc": ["-preset", "p5", "-rc", "vbr", "-b:v", "0", "-cq"], "amf": ["-quality", "quality", "-rc", "cqp", "-qp_i", "{q}", "-qp_p"],
       "qsv": ["-preset", "slow", "-global_quality"]}
CPU = {"h264": ["-c:v", "libx264", "-preset", "medium", "-crf", "18"],
       "h265": ["-c:v", "libx265", "-preset", "medium", "-crf", "20", "-x265-params", "log-level=error"],
       "webm": ["-c:v", "libvpx-vp9", "-crf", "28", "-b:v", "0", "-row-mt", "1", "-deadline", "good", "-cpu-used", "3"]}
CALIDAD_GPU = {"h264": "19", "h265": "22"}


def codificadores() -> dict[str, str]:
    """Prueba de verdad los codificadores de la GPU: que FFmpeg los conozca no significa que funcionen aquí."""
    salida = {}
    for formato, codec in (("h264", "h264"), ("h265", "hevc")):
        for tipo in GPU:
            r = _correr("ffmpeg", "-v", "error", "-nostdin", "-f", "lavfi", "-i", "color=black:s=640x360:r=24", "-frames:v", "3",
                        "-c:v", f"{codec}_{tipo}", "-f", "null", "-")
            if r.returncode == 0:
                salida[formato] = tipo
                break
    return salida


COMUN = ["-hide_banner", "-nostdin", "-y", "-v", "error", "-progress", "pipe:1", "-stats_period", "0.5"]
AUDIO = {f: ["-c:a", "libopus", "-b:a", "160k"] if f == "webm" else ["-c:a", "aac", "-b:a", "192k"] for f in FORMATOS}


def codificar_video(formato: str, gpu: str | None, fps) -> list[str]:
    if gpu:
        q = CALIDAD_GPU[formato]
        o = ["-c:v", f"{FORMATOS[formato][1]}_{gpu}", *[x.replace("{q}", q) for x in GPU[gpu]], q]
    else:
        o = CPU[formato]
    return [*o, "-g", str(round(fps * 2)), "-pix_fmt", "yuv420p", "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709",
            "-color_trc", "bt709"]


def etiquetas(formato: str, ia: bool) -> list[str]:
    nota = f"{MARCA_IA} con VideoForja Local" if ia else "Editado con VideoForja Local"
    # Los datos del original, como la ubicación de un teléfono, no pasan al resultado.
    o = ["-map_metadata", "-1", "-map_chapters", "-1", "-metadata", f"comment={nota}", "-metadata", f"description={nota}"]
    if formato != "webm":
        o += [*(["-tag:v", "hvc1"] if formato == "h265" else []), "-movflags", "+faststart"]
    return [*o, "-f", "webm" if formato == "webm" else "mp4"]


def orden(elementos: list[Elemento], p: Plan, formato: str, gpu: str | None, carpeta: Path, id_: int, destino: Path) -> list[str]:
    audio = AUDIO[formato]
    grafo = carpeta / f"union-{id_}.filtros"
    grafo.write_text(filtros_de_copia(elementos, p) if p.copia else filtros(elementos, p), encoding="utf-8")
    fuentes = [x for e in elementos for x in (*SEGURO, "-i", e.ruta)]
    if p.copia:
        lista = carpeta / f"union-{id_}.txt"
        ruta = lambda r: str(r).replace("\\", "/").replace("'", "'\\''")
        lista.write_text("ffconcat version 1.0\n" + "".join(
            f"file '{ruta(e.ruta)}'\nduration {float(n / p.fps):.6f}\n" for e, n in zip(elementos, p.cuadros)), encoding="utf-8")
        leer = ["-f", "concat", "-safe", "0", "-protocol_whitelist", "file", "-format_whitelist", "concat,mov,matroska"]
        # El relleno inicial del sonido hace que la lista empiece antes de cero y retrasaría la imagen: se compensa.
        r = _correr("ffprobe", "-v", "error", *leer, "-show_entries", "format=start_time", "-of", "csv=p=0", str(lista))
        try:
            empieza = float(r.stdout)
        except ValueError:
            empieza = 0.0
        o = [*COMUN, "-itsoffset", f"{empieza:.6f}", *leer, "-i", str(lista), *fuentes, "-/filter_complex", str(grafo), "-map", "0:v:0", "-map", "[a]", "-c:v", "copy", *audio]
    else:
        o = [*COMUN, *fuentes, "-/filter_complex", str(grafo), "-map", "[v]", "-map", "[a]", *codificar_video(formato, gpu, p.fps), *audio]
    return [str(BIN / "ffmpeg.exe"), *o, *etiquetas(formato, any(e.sonda["ia"] for e in elementos)), str(destino)]


class Proceso:
    """Un FFmpeg que informa de su avance y se puede cancelar."""

    def __init__(self):
        self.p: asyncio.subprocess.Process | None = None
        self.cancelado = False

    def cancelar(self) -> None:
        self.cancelado = True
        if self.p and self.p.returncode is None:
            self.p.kill()

    async def correr(self, args: list[str], total: float, avisar: Callable[[float], None]) -> None:
        if self.cancelado:
            raise Cancelado
        self.p = await asyncio.create_subprocess_exec(
            *args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            creationflags=subprocess.CREATE_NO_WINDOW | subprocess.BELOW_NORMAL_PRIORITY_CLASS)
        errores: list[bytes] = []

        async def quejas() -> None:
            async for linea in self.p.stderr:
                errores.append(linea)
                del errores[:-40]

        lector = asyncio.create_task(quejas())
        try:
            async for linea in self.p.stdout:
                clave, _, valor = linea.decode("ascii", "replace").strip().partition("=")
                if clave == "out_time_us" and valor.lstrip("-").isdigit():
                    avisar(min(1.0, max(0.0, int(valor) / 1e6 / total)))
            codigo = await self.p.wait()
            await lector
        finally:
            lector.cancel()
            if self.p.returncode is None:
                self.p.kill()
                await self.p.wait()
        if self.cancelado:
            raise Cancelado
        if codigo:
            texto = b"".join(errores).decode("utf-8", "replace")
            if "No space left" in texto:
                raise ErrorUsuario("Se llenó el disco durante la exportación.", "Libera espacio o elige otro disco, y pulsa Reintentar.", texto)
            raise ErrorUsuario("FFmpeg no pudo crear el video.", "Pulsa Reintentar. Si se repite, quita el último video que añadiste y prueba otra vez.", texto)


def comprobar(ruta: Path, p: Plan, formato: str) -> dict:
    """El archivo solo se entrega si se lee completo y mide lo que debe."""
    problemas = []
    try:
        s = sondear(ruta)
    except ErrorUsuario as e:
        return dict(correcto=False, problemas=[e.causa])
    f = finales(ruta)
    v, a = f.get(s["video"]["pista"]), s["audio"] and f.get(s["audio"]["pista"])
    if (s["video"]["codec"], s["video"]["ancho"], s["video"]["alto"]) != (FORMATOS[formato][1], p.ancho, p.alto):
        problemas.append("El códec o la resolución no son los pedidos.")
    if not a:
        problemas.append("Falta el sonido.")
    elif abs(v["fin"] - a["fin"]) >= 0.1:
        problemas.append("El video y el audio difieren 100 ms o más.")
    if v["paquetes"] != p.total:
        problemas.append(f"Hay {v['paquetes']} fotogramas y se esperaban {p.total}.")
    if abs(v["fin"] - p.duracion) > 0.1:
        problemas.append("La duración no es la esperada.")
    r = _correr("ffmpeg", "-v", "error", "-nostdin", "-i", str(ruta), "-map", "0:v:0", "-map", "0:a:0?", "-f", "null", "-")
    if r.returncode or r.stderr.strip():
        problemas.append("El archivo no se decodifica completo: " + r.stderr.strip()[:300])
    return dict(correcto=not problemas, problemas=problemas, duracion=round(v["fin"], 3), fotogramas=v["paquetes"], ancho=s["video"]["ancho"],
                alto=s["video"]["alto"], fps=s["video"]["fps"], codec=s["video"]["codec"], ia=s["ia"],
                diferencia_ms=round(abs(v["fin"] - a["fin"]) * 1000) if a else None)
