"""Decide cómo unir: copiar la imagen sin recodificar cuando se puede, o llevar todo a un formato común.

El sonido se rehace siempre. Pegar AAC tal cual añade el relleno de cada archivo y lo retrasa unos 44 ms por clip."""
from __future__ import annotations

from dataclasses import dataclass, field
from fractions import Fraction

from ..errores import ErrorUsuario

FORMATOS = {"h264": (".mp4", "h264", "mov"), "h265": (".mp4", "hevc", "mov"), "webm": (".webm", "vp9", "matroska")}
TRANSICIONES = {"corte": None, "cruzado": "fade", "negro": "fade", "deslizar": "slideleft"}
RESOLUCIONES = ("original", "480", "720", "1080")
MAX_ELEMENTOS = 60
HZ = 48000


@dataclass
class Elemento:
    ruta: str
    sonda: dict
    transicion: str = "corte"  # con el siguiente
    segundos: float = 0.5
    repite: bool = False  # su primer fotograma es el último del elemento anterior


@dataclass
class Plan:
    copia: bool
    motivos: list[str]
    ancho: int
    alto: int
    fps: Fraction
    cuadros: list[int]  # fotogramas de cada elemento ya normalizado
    cruces: list[int]  # fotogramas que se solapan con el siguiente
    quitados: list[int] = field(default_factory=list)  # fotogramas repetidos que se quitan del comienzo

    @property
    def total(self) -> int:
        return sum(self.cuadros) - sum(self.cruces)

    @property
    def duracion(self) -> float:
        return float(self.total / self.fps)


def medida(sonda: dict, resolucion: str) -> tuple[int, int]:
    w, h = sonda["video"]["ancho"], sonda["video"]["alto"]
    par = lambda n: max(2, round(n / 2) * 2)
    if resolucion == "original":
        return par(w), par(h)
    lado = int(resolucion)
    return (par(w * lado / h), lado) if w >= h else (lado, par(h * lado / w))


def planear(elementos: list[Elemento], formato: str, resolucion: str, quitar_repetidos: bool) -> Plan:
    if not elementos:
        raise ErrorUsuario("No hay videos para unir.", "Añade al menos uno.")
    if len(elementos) > MAX_ELEMENTOS:
        raise ErrorUsuario(f"Se pueden unir hasta {MAX_ELEMENTOS} videos a la vez.", "Únelos por partes y después une los resultados.")
    _, codec, contenedor = FORMATOS[formato]
    primero = elementos[0].sonda
    ancho, alto = medida(primero, resolucion)
    fps = min(max(Fraction(e.sonda["video"]["fps"]) for e in elementos), Fraction(60))
    quitados = [int(quitar_repetidos and e.repite and i > 0) for i, e in enumerate(elementos)]
    cuadros = [max(1, round(Fraction(e.sonda["duracion"]).limit_denominator(100000) * fps) - q) for e, q in zip(elementos, quitados)]
    cruces = []
    for i, (e, sig) in enumerate(zip(elementos, elementos[1:])):
        if e.transicion == "corte":
            cruces.append(0)
            continue
        # Un video corto no puede gastar en transiciones más que su propia duración.
        libres = min((cuadros[i] - 1) // (2 if i else 1), (cuadros[i + 1] - 1) // (2 if i + 2 < len(elementos) else 1))
        cruces.append(max(0, min(round(Fraction(e.segundos).limit_denominator(1000) * fps), libres)))
    motivos = []
    if any(cruces):
        motivos.append("Hay transiciones.")
    if any(quitados):
        motivos.append("Se quitan los fotogramas repetidos entre clips.")
    if any(e.sonda["video"]["codec"] != codec or e.sonda["contenedor"] != contenedor for e in elementos):
        motivos.append("El formato elegido es distinto del de algún video.")
    if len({e.sonda["firma"] for e in elementos}) > 1:
        motivos.append("Los videos no coinciden en resolución, fotogramas por segundo o códec.")
    elif (ancho, alto) != (primero["video"]["ancho"], primero["video"]["alto"]):
        motivos.append("Cambia la resolución.")
    if not motivos and not all(e.sonda["copiable"] for e in elementos):
        motivos.append("Algún video tiene un ritmo o una orientación que hay que normalizar.")
    return Plan(not motivos, motivos, ancho, alto, fps, cuadros, cruces, quitados)


# FFmpeg toma estas etiquetas del filtro, no de las opciones del codificador. Si falta una, los navegadores
# suponen otros colores en los videos de menos de 720 líneas.
ETIQUETA_COLOR = "setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv"


def limpiar_imagen(v: dict) -> list[str]:
    """Quita el entrelazado y pasa el HDR a color normal."""
    # A un video HD sin etiqueta los reproductores le suponen bt709, pero FFmpeg no.
    return [*(["setparams=colorspace=bt709"] if v.get("hd_sin_matriz") else []), *(["bwdif=deint=interlaced"] if v["entrelazado"] else []),
            *(["zscale=t=linear:npl=100,format=gbrpf32le,tonemap=hable:desat=0,zscale=p=bt709:t=bt709:m=bt709:r=tv,format=yuv420p"] if v["hdr"] else [])]


def _audio(i: int, entrada: int, e: Elemento, desde: int, cuantas: int) -> str:
    """El sonido de un elemento con un número exacto de muestras: silencio si no tiene o si termina antes."""
    corte = f"atrim=start_sample={desde}:end_sample={desde + cuantas},asetpts=PTS-STARTPTS"
    if not e.sonda["audio"]:
        return f"anullsrc=r={HZ}:cl=stereo,aformat=sample_fmts=fltp,{corte}[a{i}]"
    return (f"[{entrada}:{e.sonda['audio']['pista']}]aresample={HZ}:async=1:first_pts=0,"
            f"aformat=sample_fmts=fltp:channel_layouts=stereo,apad,{corte}[a{i}]")


def filtros_de_copia(elementos: list[Elemento], p: Plan) -> str:
    """Solo el sonido; la entrada 0 es la imagen, que se copia."""
    limites = [round(sum(p.cuadros[:i]) * HZ / p.fps) for i in range(len(elementos) + 1)]
    lineas = [_audio(i, i + 1, e, 0, limites[i + 1] - limites[i]) for i, e in enumerate(elementos)]
    return ";\n".join([*lineas, "".join(f"[a{i}]" for i in range(len(elementos))) + f"concat=n={len(elementos)}:v=0:a=1[a]"])


def filtros(elementos: list[Elemento], p: Plan) -> str:
    """Grafo de FFmpeg. Cada video sale con un número exacto de fotogramas y de muestras: así no se acumula desfase."""
    f = f"{p.fps.numerator}/{p.fps.denominator}"
    muestras = lambda cuadros: round(cuadros * HZ / p.fps)
    lineas = []
    for i, (e, n, q) in enumerate(zip(elementos, p.cuadros, p.quitados)):
        v, total = e.sonda["video"], n + q
        pasos = [*limpiar_imagen(v), f"fps=fps={f}:start_time=0", "scale=w=iw*sar:h=ih,setsar=1",
                  f"scale=w={p.ancho}:h={p.alto}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos:"
                  "out_color_matrix=bt709:out_range=tv",
                  f"pad={p.ancho}:{p.alto}:(ow-iw)/2:(oh-ih)/2:black", "setsar=1", "format=yuv420p", ETIQUETA_COLOR,
                  "tpad=stop_mode=clone:stop=-1", f"trim=start_frame={q}:end_frame={total}", "setpts=PTS-STARTPTS", "settb=AVTB"]
        lineas.append(f"[{i}:{v['pista']}]{','.join(pasos)}[v{i}]")
        lineas.append(_audio(i, i, e, muestras(q), muestras(n)))
    # Primero se pegan los cortes directos; después se cruzan los grupos.
    grupos: list[list[int]] = [[0]]
    for i, c in enumerate(p.cruces):
        grupos[-1].append(i + 1) if not c else grupos.append([i + 1])
    for g, ids in enumerate(grupos):
        if len(ids) == 1:
            lineas.append(f"[v{ids[0]}]fps={f},settb=AVTB[gv{g}];[a{ids[0]}]anull[ga{g}]")
        else:
            lineas.append("".join(f"[v{i}][a{i}]" for i in ids) + f"concat=n={len(ids)}:v=1:a=1[cv{g}][ga{g}];"
                          f"[cv{g}]fps={f},settb=AVTB[gv{g}]")
    largo, video, audio = sum(p.cuadros[i] for i in grupos[0]), "gv0", "ga0"
    for g in range(1, len(grupos)):
        i = grupos[g][0] - 1
        c, tipo, nuevo = p.cruces[i], elementos[i].transicion, sum(p.cuadros[k] for k in grupos[g])
        seg = float(c / p.fps)
        fin = float(largo / p.fps)
        a, b = video, f"gv{g}"
        if tipo == "negro":  # xfade=fadeblack no llega al negro del todo
            lineas.append(f"[{a}]fade=t=out:st={fin - seg:.6f}:d={seg / 2:.6f}[ma{g}];[{b}]fade=t=in:st={seg / 2:.6f}:d={seg / 2:.6f}[mb{g}]")
            a, b = f"ma{g}", f"mb{g}"
        lineas.append(f"[{a}][{b}]xfade=transition={TRANSICIONES[tipo]}:duration={seg:.6f}:offset={float((largo - c) / p.fps):.6f},"
                      f"fps={f},settb=AVTB[xv{g}]")
        curvas = ""
        if tipo == "negro":  # el sonido baja del todo antes de que suba el siguiente
            lineas.append(f"[{audio}]afade=t=out:st={fin - seg:.6f}:d={seg / 2:.6f}[na{g}];"
                          f"[ga{g}]afade=t=in:st={seg / 2:.6f}:d={seg / 2:.6f}[nb{g}]")
            entrada, curvas = f"[na{g}][nb{g}]", ":c1=nofade:c2=nofade"
        else:
            entrada = f"[{audio}][ga{g}]"
        lineas.append(f"{entrada}acrossfade=ns={muestras(c)}{curvas}[xa{g}]")
        largo, video, audio = largo + nuevo - c, f"xv{g}", f"xa{g}"
    lineas.append(f"[{video}]null[v];[{audio}]anull[a]")
    return ";\n".join(lineas)
