"""Bajar la música cuando hay voz. La vista previa usa las mismas cuentas (app/src/editor/mezcla.ts)."""
from __future__ import annotations

import math
import subprocess
from array import array
from functools import lru_cache

from ..medios.sondear import SEGURO
from ..medios.verificar import BIN, SIN_VENTANA

ONDA = 50  # valores por segundo
ATAQUE, SUELTA, HUECO = 0.25, 0.6, 1.0  # segundos: empieza a bajar antes de la voz, vuelve despacio, y no sube en pausas cortas
RITMO = 400  # valores por segundo de la curva de volumen


def crear_onda(ruta: str, pista: int | str) -> bytes:
    """El pico de cada tramo, de 0 a 255."""
    p = subprocess.run([str(BIN / "ffmpeg.exe"), "-v", "error", "-nostdin", *SEGURO, "-i", ruta, "-map", f"0:{pista}", "-af",
                        "aresample=48000:async=1:first_pts=0,aresample=4000", "-ac", "1", "-ar", "4000", "-f", "s8", "-"],
                       capture_output=True, creationflags=SIN_VENTANA).stdout
    paso = 4000 // ONDA
    return bytes(min(255, 2 * max(max(t), 0 if min(t) >= 0 else -min(t))) for t in (memoryview(p)[i:i + paso].cast("b") for i in range(0, len(p), paso)))


def con_voz(onda: bytes) -> list[tuple[float, float]]:
    """Tramos donde suena algo, en segundos del archivo. Lo que queda 18 dB por debajo del máximo cuenta como silencio."""
    umbral = max(6, max(onda, default=0) * 0.125)
    salida: list[list[float]] = []
    for i, v in enumerate(onda):
        if v >= umbral:
            if salida and i / ONDA - salida[-1][1] < 0.3:
                salida[-1][1] = (i + 1) / ONDA
            else:
                salida.append([i / ONDA, (i + 1) / ONDA])
    return [(a, b) for a, b in salida if b - a > 0.05]


@lru_cache(64)
def voz_de(ruta: str, pista: int) -> tuple[tuple[float, float], ...]:
    return tuple(con_voz(crear_onda(ruta, pista)))


def juntar(tramos: list[tuple[float, float]]) -> list[tuple[float, float]]:
    salida: list[tuple[float, float]] = []
    for a, b in sorted(tramos):
        if salida and a - salida[-1][1] < HUECO:
            salida[-1] = (salida[-1][0], max(b, salida[-1][1]))
        else:
            salida.append((a, b))
    return salida


def curva(tramos: list[tuple[float, float]], baja: float, desde: float, hasta: float) -> bytes:
    """Volumen de la música entre dos instantes, en estéreo f32. `tramos` ya viene de juntar()."""
    n = math.ceil((hasta - desde) * RITMO) + RITMO // 10
    v = array("f", [1.0]) * n
    for a, b in tramos:
        i0, i1 = max(0, math.floor((a - ATAQUE - desde) * RITMO)), min(n, math.ceil((b + SUELTA - desde) * RITMO) + 1)
        m0, m1 = max(i0, math.ceil((a - desde) * RITMO)), min(i1, math.floor((b - desde) * RITMO) + 1)
        for i in (*range(i0, min(m0, i1)), *range(max(m1, i0), i1)):
            t = desde + i / RITMO
            nivel = min(1.0, max(0.0, (t - a + ATAQUE) / ATAQUE if t < a else 1 - (t - b) / SUELTA))
            v[i] = min(v[i], 1 - (1 - baja) * nivel)
        if m1 > m0:
            v[m0:m1] = array("f", [baja]) * (m1 - m0)
    return array("f", (x for y in v for x in (y, y))).tobytes()
