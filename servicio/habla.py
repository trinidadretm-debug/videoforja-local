"""Las palabras que se dicen en el video, repartidas entre sus clips."""
from __future__ import annotations

import re

PALABRAS_POR_CLIP = 13  # lo que se dice con calma en 5 s
ESPANOL = re.compile(r"[áéíóúñ¿¡]|\b(el|la|los|las|una?|es|est[ao]s?|que|de|con|por|para|muy|hola|gracias|yo|mi|pero)\b", re.I)


def en_espanol(texto: str) -> bool:
    return bool(ESPANOL.search(texto))


def _frases(texto: str) -> list[str]:
    """Frases enteras; solo se corta por palabras la que no cabe en un clip."""
    salida = []
    for frase in re.split(r"(?<=[.!?…])\s+|\n", texto):
        p = frase.split()
        salida += [" ".join(p[i:i + PALABRAS_POR_CLIP]) for i in range(0, len(p), PALABRAS_POR_CLIP)]
    return salida


def repartir(texto: str, clips: int) -> list[str]:
    """Si hay una línea por clip, cada una va al suyo. Si no, frases seguidas con parecido número de palabras.

    Ningún clip queda vacío mientras haya frases: en una escena donde se habla, el modelo se inventa lo que falta."""
    texto = re.sub(r"[<>]", "", texto)
    lineas = [" ".join(x.split()) for x in texto.splitlines() if x.strip()]
    if len(lineas) == clips:
        return lineas
    quedan, salida = _frases(texto), []
    for faltan in range(clips, 0, -1):
        media, grupo = sum(len(x.split()) for x in quedan) / faltan, []
        while quedan and (faltan == 1 or not grupo or (
                len(quedan) >= faltan and sum(len(x.split()) for x in grupo) + len(quedan[0].split()) / 2 <= media)):
            grupo.append(quedan.pop(0))
        salida.append(" ".join(grupo))
    return salida
