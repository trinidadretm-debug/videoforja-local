"""Copias ligeras para que la vista previa vaya fluida. La exportación siempre usa los originales."""
from __future__ import annotations

import asyncio
import logging
import os
from fractions import Fraction
from pathlib import Path
from typing import Callable

from ..errores import ErrorUsuario
from ..medios.sondear import SEGURO
from ..medios.verificar import BIN, _correr
from ..rutas import Datos
from ..union.almacen import Uniones
from ..union.ffmpeg import Proceso
from ..union.plan import ETIQUETA_COLOR, limpiar_imagen
from .mezcla import con_voz, crear_onda

log = logging.getLogger("videoforja.ligeras")
CUADROS_TIRA = 40


class Ligeras:
    def __init__(self, uniones: Uniones, datos: Datos, publicar: Callable[[dict], None]):
        self.u, self.datos, self.publicar = uniones, datos, publicar
        self.cola: asyncio.Queue[int] = asyncio.Queue()
        self.estados: dict[int, dict] = {}
        self.voces: dict[int, list] = {}
        for f in datos.ligeras.glob("*.parcial"):
            f.unlink(missing_ok=True)

    def ruta(self, id_: int, extension: str = "mp4") -> Path:
        return self.datos.ligeras / f"{id_}.{extension}"

    def ver(self, id_: int) -> dict:
        m = self.u.medio(id_)
        lista = self.ruta(id_).is_file()
        e = dict(estado="lista") if lista else self.estados.get(id_, dict(estado="falta"))
        return {**m, "ligera": {**e, "url": self.u.direccion(self.ruta(id_)) if lista else None, "voz": self.voz(id_) if lista else []}}

    def voz(self, id_: int) -> list[tuple[float, float]]:
        """Dónde suena algo; con esto la vista previa baja la música igual que la exportación."""
        if id_ not in self.voces:
            onda = self.ruta(id_, "onda")
            self.voces[id_] = con_voz(onda.read_bytes()) if onda.is_file() else []
        return self.voces[id_]

    def pedir(self, id_: int) -> dict:
        v = self.ver(id_)
        if v["disponible"] and v["ligera"]["estado"] in ("falta", "error"):
            self.estados[id_] = dict(estado="preparando", parte=0)
            self.cola.put_nowait(id_)
            v = self.ver(id_)
        return v

    def _avisar(self, id_: int) -> None:
        self.publicar(dict(tipo="medio", medio=self.ver(id_)))

    async def bucle(self) -> None:
        while True:
            id_ = await self.cola.get()
            try:
                await self._preparar(id_)
                self.estados.pop(id_, None)
            except ErrorUsuario as e:
                log.error("Copia ligera %s: %s %s", id_, e.causa, e.detalle)
                self.estados[id_] = dict(estado="error", error=dict(causa="No se pudo preparar la vista previa de este archivo.", que_hacer=(
                    "Comprueba que hay espacio en el disco y vuelve a abrir el proyecto." if "disco" in e.causa else
                    "Puedes exportarlo igualmente, o convertirlo antes a MP4.")))
            except Exception:
                log.exception("Copia ligera %s", id_)
                self.estados[id_] = dict(estado="error", error=dict(causa="No se pudo preparar la vista previa de este archivo.",
                                                                    que_hacer="Vuelve a abrir el proyecto."))
            self._avisar(id_)

    async def _preparar(self, id_: int) -> None:
        origen, sonda = self.u.video(id_), self.u.sonda(id_)
        v, a, dura = sonda["video"], sonda["audio"], sonda["duracion"]
        parcial = self.ruta(id_, "mp4.parcial")
        args = [str(BIN / "ffmpeg.exe"), "-hide_banner", "-nostdin", "-y", "-v", "error", "-progress", "pipe:1", "-stats_period", "0.5",
                *SEGURO, "-i", str(origen)]
        if v:
            fps = min(Fraction(v["fps"]), Fraction(60))
            n = max(1, round(Fraction(dura).limit_denominator(100000) * fps))
            args += ["-map", f"0:{v['pista']}", "-vf", ",".join([
                *limpiar_imagen(v), f"fps=fps={fps}:start_time=0", "scale=w=iw*sar:h=ih,setsar=1",
                "scale=w='min(iw,if(gte(iw,ih),960,540))':h=-2:out_color_matrix=bt709:out_range=tv",
                "scale=w='trunc(iw/2)*2':h=ih", "format=yuv420p", ETIQUETA_COLOR, "tpad=stop_mode=clone:stop=-1", f"trim=end_frame={n}"]),
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-bf", "0", "-g", "12", "-colorspace", "bt709",
                "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"]
        if a:
            args += ["-map", f"0:{a['pista']}", "-af", "aresample=48000:async=1:first_pts=0", "-ac", "2", "-c:a", "aac", "-b:a", "160k"]
        args += ["-map_metadata", "-1", "-movflags", "+faststart", "-t", f"{dura:.6f}", "-f", "mp4", str(parcial)]

        ultimo = [0.0]

        def avance(x: float) -> None:
            if x - ultimo[0] >= 0.02:
                ultimo[0] = x
                self.estados[id_] = dict(estado="preparando", parte=x)
                self._avisar(id_)

        try:
            await Proceso().correr(args, dura, avance)
            await asyncio.to_thread(self._adornos, id_, parcial, sonda)
            os.replace(parcial, self.ruta(id_))  # lo último: si existe, todo lo demás también
        finally:
            parcial.unlink(missing_ok=True)

    def _adornos(self, id_: int, ligera: Path, sonda: dict) -> None:
        """Forma de onda y tira de fotogramas para la línea de tiempo."""
        if sonda["audio"]:
            self.ruta(id_, "onda").write_bytes(crear_onda(str(ligera), "a:0"))
        if sonda["video"]:
            _correr("ffmpeg", "-v", "error", "-nostdin", "-y", "-skip_frame", "nokey", "-i", str(ligera), "-map", "0:v:0", "-vf",
                    f"fps={CUADROS_TIRA / sonda['duracion']:.6f}:start_time=0,scale=-2:54,tpad=stop_mode=clone:stop=-1,tile={CUADROS_TIRA}x1",
                    "-frames:v", "1", "-update", "1", "-q:v", "5", "-f", "image2", "-c:v", "mjpeg", str(self.ruta(id_, "jpg")))

    def adorno(self, id_: int, extension: str) -> Path:
        ruta = self.ruta(id_, extension)
        if not ruta.is_file():
            raise ErrorUsuario("Todavía no está preparado.", "Espera a que termine la copia ligera.", codigo=404)
        return ruta
