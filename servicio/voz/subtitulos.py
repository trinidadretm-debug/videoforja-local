"""Subtítulos: agrupar palabras en frases legibles, y leer y escribir archivos SRT."""
from __future__ import annotations

import os
import re
import textwrap
from pathlib import Path

from ..errores import ErrorUsuario
from ..medios.archivos import de_red, sincronizar

MAX_SRT = 5 * 2**20
MAX_SUBTITULOS = 2500
MAX_LETRAS = 500  # lo que admite un texto del editor
PAUSA, MAS_LARGO, MAS_CORTO = 0.7, 6.0, 1.0
TIEMPO = re.compile(r"(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})\s*-->\s*(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})")


def cortar(palabras: list[tuple[float, float, str]], letras: int = 84) -> list[dict]:
    """Corta en los finales de frase y en las pausas; si una frase no cabe, en la última coma o a la mitad."""
    grupos: list[list[tuple[float, float, str]]] = []
    actual: list[tuple[float, float, str]] = []
    largo = lambda g: len("".join(p[2] for p in g).strip())
    for p in palabras:
        if actual and (p[0] - actual[-1][1] > PAUSA or (actual[-1][2].rstrip("»\"') ").endswith((".", "?", "!", "…")) and largo(actual) > 12)):
            grupos.append(actual)
            actual = []
        actual.append(p)
        if largo(actual) > letras or actual[-1][1] - actual[0][0] > MAS_LARGO:
            comas = [i + 1 for i, x in enumerate(actual[:-1]) if x[2].rstrip().endswith((",", ";", ":")) and largo(actual[:i + 1]) > letras / 4]
            corte = comas[-1] if comas else max(1, len(actual) // 2)
            if corte < len(actual):
                grupos.append(actual[:corte])
                actual = actual[corte:]
    if actual:
        grupos.append(actual)
    salida = []
    for i, g in enumerate(grupos):
        siguiente = grupos[i + 1][0][0] if i + 1 < len(grupos) else float("inf")
        desde = g[0][0]
        hasta = min(siguiente, max(g[-1][1] + 0.2, desde + MAS_CORTO))
        if (texto := "".join(p[2] for p in g).strip()) and hasta > desde:
            salida.append(dict(desde=round(desde, 3), hasta=round(hasta, 3), texto=texto))
    return salida


def _ruta(texto: str, que_hacer: str) -> Path:
    ruta = Path(texto)
    if de_red(texto) or "\0" in texto or not ruta.is_absolute() or ruta.suffix.lower() != ".srt":
        raise ErrorUsuario("Los subtítulos deben ser un archivo SRT de este equipo.", que_hacer)
    return ruta


def leer_srt(origen: str) -> list[dict]:
    otro = "Elige un archivo .srt de este equipo."
    ruta = _ruta(origen, otro)
    if not ruta.is_file():
        raise ErrorUsuario(f"No se encontró «{ruta.name}».", otro)
    if ruta.stat().st_size > MAX_SRT:
        raise ErrorUsuario(f"«{ruta.name}» es demasiado grande para ser un SRT.", otro)
    b = ruta.read_bytes()
    for codigo in (("utf-16",) if b[:2] in (b"\xff\xfe", b"\xfe\xff") else ("utf-8-sig", "cp1252", "latin-1")):
        try:
            texto = b.decode(codigo)
            break
        except UnicodeDecodeError:
            continue
    else:
        raise ErrorUsuario(f"No se pudo leer «{ruta.name}».", otro)
    lineas = re.sub(r"\r\n?", "\n", texto).split("\n")
    tiempos = [(i, m) for i, l in enumerate(lineas) if (m := TIEMPO.search(l))]
    salida = []
    for k, (i, m) in enumerate(tiempos):
        x = [int(v or 0) for v in m.groups()[:3]] + [int(m[4].ljust(3, "0"))], [int(v or 0) for v in m.groups()[4:7]] + [int(m[8].ljust(3, "0"))]
        desde, hasta = (h * 3600 + mi * 60 + s + ms / 1000 for h, mi, s, ms in x)
        fin = tiempos[k + 1][0] if k + 1 < len(tiempos) else len(lineas)
        cuerpo = lineas[i + 1:fin]
        numero = int(n) if i and (n := lineas[i - 1].strip().lstrip("\ufeff")).isdecimal() else -1
        while cuerpo and not cuerpo[-1].strip():
            cuerpo.pop()
        if k + 1 < len(tiempos) and cuerpo and cuerpo[-1].strip().isdigit() and (
                len(cuerpo) == 1 or not cuerpo[-2].strip() or cuerpo[-1].strip() == str(numero + 1)):
            cuerpo.pop()  # el número del siguiente
        # Fuera las marcas de estilo (<i>, {\an8}); el texto se muestra siempre como texto.
        limpio = re.sub(r"</?[a-zA-Z][^>\n]*>|\{\\[^}\n]*\}", "", "\n".join(l.strip() for l in cuerpo if l.strip())).strip()
        if limpio and hasta > desde:
            salida.append(dict(desde=desde, hasta=hasta, texto=limpio[:MAX_LETRAS]))
    if not salida:
        raise ErrorUsuario(f"«{ruta.name}» no tiene subtítulos que se puedan leer.", otro)
    if len(salida) > MAX_SUBTITULOS:
        raise ErrorUsuario(f"«{ruta.name}» tiene más de {MAX_SUBTITULOS} subtítulos.", "Divídelo en partes e importa una.")
    return sorted(salida, key=lambda x: x["desde"])


def _hora(s: float) -> str:
    ms = round(s * 1000)
    return f"{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02},{ms % 1000:03}"


def escribir_srt(destino: str, subtitulos: list[dict]) -> str:
    ruta = _ruta(destino, "Elige una carpeta de este equipo y un nombre terminado en .srt.")
    if not ruta.parent.is_dir():
        raise ErrorUsuario("Esa carpeta no existe.", "Elige otra.")
    partes = []
    for i, x in enumerate(subtitulos, 1):
        # Las líneas largas se parten; una línea vacía terminaría el subtítulo antes de tiempo.
        cuerpo = "\n".join(t for l in x["texto"].splitlines() for t in textwrap.wrap(l, 42))
        partes.append(f"{i}\n{_hora(x['desde'])} --> {_hora(x['hasta'])}\n{cuerpo}\n")
    parcial = ruta.with_name(ruta.name + ".parcial")
    try:
        parcial.write_text("\n".join(partes), encoding="utf-8", newline="\r\n")
        sincronizar(parcial)
        os.replace(parcial, ruta)
    except OSError as e:
        parcial.unlink(missing_ok=True)
        raise ErrorUsuario("No se pudo guardar el archivo SRT.", "Comprueba que hay espacio y que no está abierto en otro programa, o elige otra carpeta.", str(e))
    return str(ruta)
