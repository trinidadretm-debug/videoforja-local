"""Convierte la línea de tiempo en un video, siempre desde los originales.

La imagen se hace por tramos con pocos archivos abiertos a la vez: un proyecto de cientos de cortes no agota la memoria.
Las cuentas de posición, color y fundidos son las mismas que usa la vista previa (app/src/editor/dibujo.ts)."""
from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from fractions import Fraction
from pathlib import Path
from typing import Callable

from ..errores import ErrorUsuario
from ..medios.sondear import SEGURO
from ..union.ffmpeg import AUDIO, BIN, COMUN, Proceso, codificar_video, etiquetas
from ..union.plan import ETIQUETA_COLOR, HZ, Plan, limpiar_imagen
from . import mezcla as Z
from .documento import SONIDO, Clip, Documento

POR_TRAMO = 16
SALTO_EXACTO = ("mov", "matroska", "wav", "flac")  # en los demás, saltar dentro del archivo puede descolocar el sonido


@dataclass
class Fuente:
    ruta: str
    sonda: dict


@dataclass
class Montaje:
    doc: Documento
    fuentes: dict[int, Fuente]
    titulos: dict[int, Path]  # imagen de cada clip de texto, ya al tamaño de salida
    ancho: int
    alto: int
    voz: list[tuple[float, float]] = field(default_factory=list)  # segundos del proyecto en que se habla

    def buscar_voz(self) -> None:
        """Solo si hay música que bajar: leer los sonidos tarda."""
        pistas = {p.id: p for p in self.doc.pistas}
        oidos = audibles(self)
        if any(pistas[c.pista].tipo == "musica" and pistas[c.pista].baja < 1 for c, _ in oidos):
            self.voz = Z.juntar([x for c, _ in oidos if pistas[c.pista].voz and pistas[c.pista].tipo != "musica"
                                 for x in en_proyecto(c, Z.voz_de(self.fuentes[c.medio].ruta, self.fuentes[c.medio].sonda["audio"]["pista"]), float(self.fps))])

    @property
    def fps(self) -> Fraction:
        return Fraction(self.doc.fps)

    @property
    def plan(self) -> Plan:
        return Plan(False, [], self.ancho, self.alto, self.fps, [self.doc.total], [])

    @property
    def ia(self) -> bool:
        return any(f.sonda["ia"] for f in self.fuentes.values())


def medida_salida(doc: Documento, resolucion: str) -> tuple[int, int]:
    if resolucion == "original":
        return doc.ancho, doc.alto
    lado, par = int(resolucion), lambda n: max(2, round(n / 2) * 2)
    return (par(doc.ancho * lado / doc.alto), lado) if doc.ancho >= doc.alto else (lado, par(doc.alto * lado / doc.ancho))


def comprobar_montaje(doc: Documento, titulos: dict[int, str]) -> None:
    if not doc.total:
        raise ErrorUsuario("La línea de tiempo está vacía.", "Añade al menos un video, un sonido o un texto.")
    if any(c.texto and c.texto.contenido.strip() and str(c.id) not in titulos and c.id not in titulos for c in doc.clips):
        raise ErrorUsuario("Falta la imagen de un título.", "Vuelve a exportar desde el editor.")


# --- qué se ve y qué se oye en cada momento ---
def vecinos(doc: Documento) -> dict[int, tuple[Clip | None, Clip | None]]:
    """Para cada clip, el anterior y el siguiente de su pista si se solapan con una transición."""
    salida: dict[int, tuple[Clip | None, Clip | None]] = {c.id: (None, None) for c in doc.clips}
    for p in doc.pistas:
        fila = sorted((c for c in doc.clips if c.pista == p.id), key=lambda c: c.inicio)
        for a, b in zip(fila, fila[1:]):
            if b.transicion != "corte" and b.inicio < a.fin:
                salida[a.id] = (salida[a.id][0], b)
                salida[b.id] = (a, None)
    return salida


def fundidos(c: Clip, antes: Clip | None, despues: Clip | None, tapa: Callable[[Clip, Clip], bool] = lambda b, a: True) -> tuple[list, list]:
    """Fundidos de imagen y de sonido: (sube, desde, cuánto), en fotogramas del clip."""
    propios = [(True, 0, c.entra)] if c.entra else []
    if c.sale:
        propios.append((False, c.dura - c.sale, c.sale))
    imagen, sonido = list(propios), list(propios)
    if antes:
        d = antes.fin - c.inicio
        if c.transicion == "negro":
            imagen.append((True, d / 2, d / 2))
            sonido.append((True, d / 2, d / 2))
        else:
            sonido.append((True, 0, d))
            if c.transicion == "cruzado":
                imagen.append((True, 0, d))
    if despues:
        d = c.fin - despues.inicio
        if despues.transicion == "negro":
            imagen.append((False, c.dura - d, d / 2))
            sonido.append((False, c.dura - d, d / 2))
        else:
            sonido.append((False, c.dura - d, d))
            if despues.transicion == "cruzado" and not tapa(despues, c):
                imagen.append((False, c.dura - d, d))  # lo que el siguiente no cubre también se desvanece
    return imagen, sonido


def tamano(c: Clip, m: Montaje) -> tuple[float, float]:
    """Tamaño del clip ya recortado y escalado, sin girar."""
    v = m.fuentes[c.medio].sonda["video"]
    w, h = v["ancho"] * (1 - c.recorte[0] - c.recorte[2]), v["alto"] * (1 - c.recorte[1] - c.recorte[3])
    f = min(m.ancho / w, m.alto / h) * c.escala
    return w * f, h * f


def tapa(m: Montaje) -> Callable[[Clip, Clip], bool]:
    def f(b: Clip, a: Clip) -> bool:
        if b.giro or a.giro or b.opacidad < 1:
            return False
        (bw, bh), (aw, ah) = tamano(b, m), tamano(a, m)
        # Lo que queda fuera de la imagen no cuenta.
        lados = lambda c, w, t, eje: (max(0, t / 2 + eje * t - w / 2), min(t, t / 2 + eje * t + w / 2))
        return all(lb[0] <= la[0] + 1 and lb[1] >= la[1] - 1 for lb, la in (
            (lados(b, bw, m.ancho, b.x), lados(a, aw, m.ancho, a.x)), (lados(b, bh, m.alto, b.y), lados(a, ah, m.alto, a.y))))
    return f


def tramos(clips: list[Clip], total: int, maximo: int = POR_TRAMO) -> list[tuple[int, int]]:
    cortes = sorted({total, *(x for c in clips for x in (c.inicio, c.fin) if 0 < x < total)})
    salida, desde = [], 0
    while desde < total:
        hasta = None
        for c in (x for x in cortes if x > desde):
            if hasta is not None and sum(k.inicio < c and k.fin > desde for k in clips) > maximo:
                break
            hasta = c
        salida.append((desde, hasta))
        desde = hasta
    return salida


def color(c: Clip) -> list[str]:
    """Las mismas fórmulas que brightness(), contrast() y saturate() de CSS."""
    pasos = []
    if c.brillo != 1 or c.contraste != 1:
        e = f"'clip(clip(val*{c.brillo:.4f},0,255)*{c.contraste:.4f}+{127.5 * (1 - c.contraste):.4f},0,255)'"
        pasos.append(f"lutrgb=r={e}:g={e}:b={e}")
    s = c.saturacion
    if s != 1:
        r, g, b = .213, .715, .072
        filas = ((r + (1 - r) * s, g * (1 - s), b * (1 - s)), (r * (1 - s), g + (1 - g) * s, b * (1 - s)), (r * (1 - s), g * (1 - s), b + (1 - b) * s))
        pasos.append("colorchannelmixer=" + ":".join(f"{x}{y}={v:.5f}" for x, fila in zip("rgb", filas) for y, v in zip("rgb", fila)))
    return pasos


def girar(grados: float) -> list[str]:
    g = grados % 360
    if g in (0, 90, 180, 270):
        return {0: [], 90: ["transpose=clock"], 180: ["hflip", "vflip"], 270: ["transpose=cclock"]}[g]
    a = f"{g}*PI/180"
    return [f"rotate=a={a}:ow='ceil(rotw({a}))':oh='ceil(roth({a}))':c=black@0"]


def orden_imagen(m: Montaje, desde: int, hasta: int, formato: str, gpu: str | None, carpeta: Path, nombre: str, destino: Path) -> list[str]:
    doc, fps = m.doc, m.fps
    f = f"{fps.numerator}/{fps.denominator}"
    seg = lambda n: f"{float(Fraction(n).limit_denominator(1000) / fps):.6f}"
    visibles = {p.id: i for i, p in enumerate(doc.pistas) if not p.oculta and p.tipo not in SONIDO}
    # La primera pista de la lista es la de más arriba: se dibuja al final.
    clips = sorted((c for c in doc.clips if c.pista in visibles and c.inicio < hasta and c.fin > desde and (c.medio or c.id in m.titulos)),
                   key=lambda c: (-visibles[c.pista], c.inicio))
    junto, cubre = vecinos(doc), tapa(m)
    entradas, lineas = [], [f"color=black:s={m.ancho}x{m.alto}:r={f},trim=end_frame={hasta - desde},format=gbrp[b0]"]
    for i, c in enumerate(clips):
        k0, k1 = max(0, desde - c.inicio), min(c.dura, hasta - c.inicio)
        antes, despues = junto[c.id]
        if c.medio:
            fu = m.fuentes[c.medio]
            v = fu.sonda["video"]
            en = c.desde + float(k0 / fps) * c.velocidad
            previo = min(en, 2 / float(Fraction(v["fps"])))  # un poco antes, para no perder el fotograma que ya se estaba viendo
            entradas += ["-threads", "4", *SEGURO, "-ss", f"{en - previo:.6f}", "-i", fu.ruta]
            sw, sh = (max(2, round(x)) for x in tamano(c, m))
            r = c.recorte
            pasos = [*limpiar_imagen(v), f"setpts=(PTS-{previo:.6f}/TB)/{c.velocidad}", f"fps=fps={f}:start_time=0"]
            if any(r):
                pasos.append(f"crop=w=iw*{1 - r[0] - r[2]:.5f}:h=ih*{1 - r[1] - r[3]:.5f}:x=iw*{r[0]:.5f}:y=ih*{r[1]:.5f}")
            pasos += [f"scale=w={sw}:h={sh}:flags=bicubic", "setsar=1", "format=gbrap", "tpad=stop_mode=clone:stop=-1", f"trim=end_frame={k1 - k0}"]
            pasos += color(c)
            pista = v["pista"]
        else:
            entradas += ["-framerate", f, "-loop", "1", "-protocol_whitelist", "file", "-i", str(m.titulos[c.id])]
            pasos, pista = [f"trim=end_frame={k1 - k0}", "setsar=1", "format=gbrap"], "v"
        if c.opacidad < 1:
            pasos.append(f"colorchannelmixer=aa={c.opacidad:.4f}")
        pasos += girar(c.giro)
        pasos.append(f"settb=1/({f}),setpts=PTS-STARTPTS+{k0}")  # tiempo contado desde el comienzo del clip
        for sube, st, d in fundidos(c, antes, despues, cubre)[0]:
            pasos.append(f"fade=t={'in' if sube else 'out'}:st={seg(st)}:d={seg(d)}:alpha=1")
        pasos.append(f"setpts=PTS+{c.inicio - desde}")
        lineas.append(f"[{i}:{pista}]{','.join(pasos)}[c{i}]")
        x = f"{m.ancho * (0.5 + c.x):.3f}-w/2"
        if antes and c.transicion == "deslizar":
            x += f"+W*(1-clip((t-{seg(c.inicio - desde)})/{seg(antes.fin - c.inicio)},0,1))"
        if despues and despues.transicion == "deslizar":
            x += f"-W*clip((t-{seg(despues.inicio - desde)})/{seg(c.fin - despues.inicio)},0,1)"
        lineas.append(f"[b{i}][c{i}]overlay=x='{x}':y='{m.alto * (0.5 + c.y):.3f}-h/2':format=gbrp:eof_action=pass[b{i + 1}]")
    lineas.append(f"[b{len(clips)}]scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,{ETIQUETA_COLOR}[v]")
    grafo = carpeta / f"{nombre}.filtros"
    grafo.write_text(";\n".join(lineas), encoding="utf-8")
    return [*COMUN, *entradas, "-/filter_complex", str(grafo), "-map", "[v]", *codificar_video(formato, gpu, fps), "-frames:v", str(hasta - desde),
            "-video_track_timescale", str(fps.numerator * (1 if fps.numerator >= 1000 else 512)), "-f", "mp4", str(destino)]


def en_proyecto(c: Clip, tramos, fps: float) -> list[tuple[float, float]]:
    """Pasa tramos del archivo a segundos del proyecto, recortados a lo que se oye del clip."""
    ini, fin = c.inicio / fps, c.fin / fps
    x = [(max(ini, ini + (a - c.desde) / c.velocidad), min(fin, ini + (b - c.desde) / c.velocidad)) for a, b in tramos]
    return [(a, b) for a, b in x if b > a]


def audibles(m: Montaje) -> list[tuple[Clip, float]]:
    pistas = {p.id: p for p in m.doc.pistas}
    return [(c, c.volumen * pistas[c.pista].volumen) for c in m.doc.clips
            if c.medio and not c.mudo and not pistas[c.pista].muda and m.fuentes[c.medio].sonda["audio"] and c.volumen * pistas[c.pista].volumen > 0]


def ritmo(v: float) -> list[str]:
    pasos = []
    while v < 0.5:
        pasos.append("atempo=0.5")
        v /= 0.5
    return [*pasos, *([f"atempo={v:.6f}"] if abs(v - 1) > 1e-6 else [])]


def orden_sonido(m: Montaje, desde: int, hasta: int, carpeta: Path, nombre: str, destino: Path) -> list[str]:
    muestra = lambda n: round(Fraction(n).limit_denominator(1000) * HZ / m.fps)
    junto, m0, m1 = vecinos(m.doc), muestra(desde), muestra(hasta)
    entradas, lineas, mezcla = [], [f"anullsrc=r={HZ}:cl=stereo,atrim=end_sample={m1 - m0},aformat=sample_fmts=fltp[s]"], ["[s]"]
    pistas, musicas = {p.id: p for p in m.doc.pistas}, {}  # música que baja con la voz, según cuánto baja
    n = 0
    for c, volumen in audibles(m):
        if c.inicio >= hasta or c.fin <= desde:
            continue
        fu = m.fuentes[c.medio]
        salta = fu.sonda["contenedor"] in SALTO_EXACTO and c.desde > 0
        entradas += [*SEGURO, *(["-ss", f"{c.desde:.6f}"] if salta else []), "-i", fu.ruta]
        ini, fin = muestra(c.inicio), muestra(c.fin)
        pasos = [f"aresample={HZ}:async=1:first_pts=0", "aformat=sample_fmts=fltp:channel_layouts=stereo"]
        if not salta and c.desde:
            pasos.append(f"atrim=start_sample={round(c.desde * HZ)},asetpts=PTS-STARTPTS")
        pasos += [*ritmo(c.velocidad), "apad", f"atrim=end_sample={fin - ini},asetpts=N/SR/TB"]
        for sube, st, d in fundidos(c, *junto[c.id])[1]:
            pasos.append(f"afade=t={'in' if sube else 'out'}:ss={muestra(st)}:ns={max(1, muestra(d))}:curve=tri")
        if volumen != 1:
            pasos.append(f"volume={volumen:.5f}")
        # El clip se procesa entero y luego se toma la parte del tramo: el empalme no se nota.
        a, b = max(ini, m0), min(fin, m1)
        pasos.append(f"atrim=start_sample={a - ini}:end_sample={b - ini},asetpts=N/SR/TB,adelay=delays={a - m0}S:all=1")
        lineas.append(f"[{n}:{fu.sonda['audio']['pista']}]{','.join(pasos)}[a{n}]")
        p = pistas[c.pista]
        (musicas.setdefault(p.baja, []) if p.tipo == "musica" and p.baja < 1 and m.voz else mezcla).append(f"[a{n}]")
        n += 1
    for i, (baja, suyas) in enumerate(musicas.items()):
        f = carpeta / f"{nombre}-{i}.curva"
        f.write_bytes(Z.curva(m.voz, baja, m0 / HZ, m1 / HZ))
        entradas += ["-f", "f32le", "-ar", str(Z.RITMO), "-ac", "2", "-i", str(f)]
        lineas.append(f"[{n + i}:0]aresample={HZ},aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=end_sample={m1 - m0}[k{i}]")
        lineas.append(f"{''.join(suyas)}amix=inputs={len(suyas)}:normalize=0:duration=longest:dropout_transition=0,apad,atrim=end_sample={m1 - m0}[u{i}]")
        lineas.append(f"[u{i}][k{i}]amultiply[m{i}]")
        mezcla.append(f"[m{i}]")
    lineas.append(f"{''.join(mezcla)}amix=inputs={len(mezcla)}:normalize=0:duration=first:dropout_transition=0,apad,atrim=end_sample={m1 - m0}[a]")
    grafo = carpeta / f"{nombre}.filtros"
    grafo.write_text(";\n".join(lineas), encoding="utf-8")
    return [*COMUN, *entradas, "-/filter_complex", str(grafo), "-map", "[a]", "-f", "f32le", "-c:a", "pcm_f32le", str(destino)]


async def mezclar(m: Montaje, carpeta: Path, nombre: str, proceso: Proceso, avisar: Callable[[float], None]) -> Path:
    """Todo el sonido de la línea de tiempo en un archivo f32 estéreo de 48 kHz."""
    total, sonido = m.doc.total, carpeta / f"{nombre}.f32"
    await asyncio.to_thread(m.buscar_voz)
    with sonido.open("wb") as todo:
        for i, (a, b) in enumerate(tramos([c for c, _ in audibles(m)], total)):
            parte = carpeta / f"{nombre}-{i}.f32"
            await proceso.correr([str(BIN / "ffmpeg.exe"), *orden_sonido(m, a, b, carpeta, f"{nombre}-s{i}", parte)],
                                 float((b - a) / m.fps), lambda x: avisar((a + (b - a) * x) / total))
            with parte.open("rb") as f:
                while trozo := f.read(2**20):
                    todo.write(trozo)
            parte.unlink()
    return sonido


async def renderizar(m: Montaje, formato: str, gpu: str | None, carpeta: Path, id_: int, destino: Path, proceso: Proceso,
                     avisar: Callable[[float], None]) -> None:
    """Deja el video en `destino`. Todo lo intermedio se llama `union-<id>…` y lo borra quien llama."""
    total, fps = m.doc.total, m.fps
    ocultas = {p.id for p in m.doc.pistas if p.oculta or p.tipo in SONIDO}
    por_imagen = tramos([c for c in m.doc.clips if c.pista not in ocultas], total)
    lista = carpeta / f"union-{id_}.txt"
    piezas = [carpeta / f"union-{id_}-{i}.mp4" for i in range(len(por_imagen))]
    for i, (a, b) in enumerate(por_imagen):
        await proceso.correr([str(BIN / "ffmpeg.exe"), *orden_imagen(m, a, b, formato, gpu, carpeta, f"union-{id_}-{i}", piezas[i])],
                             float((b - a) / fps), lambda x: avisar((a + (b - a) * x) / total * 0.93))
    sonido = await mezclar(m, carpeta, f"union-{id_}", proceso, lambda x: avisar(0.93 + x * 0.04))
    lista.write_text("ffconcat version 1.0\n" + "".join(
        f"file '{p.name}'\nduration {float((b - a) / fps):.6f}\n" for p, (a, b) in zip(piezas, por_imagen)), encoding="utf-8")
    await proceso.correr([str(BIN / "ffmpeg.exe"), *COMUN, "-f", "concat", "-safe", "0", "-protocol_whitelist", "file", "-format_whitelist", "concat,mov",
                          "-i", str(lista), "-f", "f32le", "-ar", str(HZ), "-ac", "2", "-i", str(sonido), "-map", "0:v:0", "-map", "1:a:0",
                          "-c:v", "copy", "-af", "alimiter=level=0:limit=0.98:latency=1", *AUDIO[formato], *etiquetas(formato, m.ia), str(destino)],
                         float(total / fps), lambda x: avisar(0.97 + 0.03 * x))
