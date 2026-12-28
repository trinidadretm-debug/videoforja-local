"""Entrada de imágenes, último fotograma y guardado seguro. FFmpeg siempre con lista de argumentos."""
from __future__ import annotations

import json
import os
import re
import shutil
import uuid
from pathlib import Path

from ..errores import ErrorUsuario
from .sondear import SEGURO
from .verificar import _correr

IMAGENES = {".png": "png", ".jpg": "mjpeg", ".jpeg": "mjpeg", ".webp": "webp"}
MAX_IMAGEN = 50 * 2**20
COPIA = re.compile(r"[0-9a-f]{32}\.(png|jpe?g|webp)")


def de_red(ruta: str) -> bool:
    """Windows acepta las dos barras, también mezcladas: «/\\equipo» es una ruta de red."""
    return ruta.replace("/", "\\").startswith("\\\\")


def importar_imagen(origen: str, carpeta: Path) -> Path:
    """Valida la imagen y la copia al proyecto; el original no se toca."""
    mal = lambda causa: ErrorUsuario(causa, "Elige una imagen PNG, JPG o WebP de este equipo, de hasta 50 MB.")
    if de_red(origen) or "\0" in origen:
        raise mal("La imagen debe estar en un disco de este equipo.")
    ruta = Path(origen)
    if not ruta.is_absolute() or ruta.suffix.lower() not in IMAGENES or not ruta.is_file():
        raise mal("No se encontró la imagen o su formato no se admite.")
    if ruta.stat().st_size > MAX_IMAGEN:
        raise mal("La imagen es demasiado grande.")
    copia = carpeta / f"{uuid.uuid4().hex}{ruta.suffix.lower()}"
    try:
        shutil.copyfile(ruta, copia)
        r = _correr("ffprobe", "-v", "error", "-protocol_whitelist", "file", "-show_streams", "-of", "json", str(copia))
        pistas = json.loads(r.stdout or "{}").get("streams", [])
        if (r.returncode or len(pistas) != 1 or pistas[0].get("codec_name") != IMAGENES[copia.suffix]
                or not 64 <= min(pistas[0].get("width", 0), pistas[0].get("height", 0))
                or max(pistas[0]["width"], pistas[0]["height"]) > 16384
                or _correr("ffmpeg", "-v", "error", "-xerror", "-nostdin", "-protocol_whitelist", "file", "-i", str(copia),
                           "-f", "null", "-").returncode):
            raise mal("El archivo no es una imagen válida.")
        sincronizar(copia)
    except BaseException:
        copia.unlink(missing_ok=True)
        raise
    return copia


def ultimo_fotograma(video: Path, fotogramas: int, destino: Path) -> Path:
    r = _correr("ffmpeg", "-v", "error", "-nostdin", "-y", "-i", str(video), "-map", "0:v:0",
                "-vf", f"select=eq(n\\,{fotogramas - 1})", "-frames:v", "1", "-update", "1", str(destino))
    if r.returncode or not destino.is_file():
        raise ErrorUsuario("No se pudo leer el final del clip anterior.", "Vuelve a generar el clip anterior.", r.stderr)
    return destino


def miniatura(video: Path, destino: Path) -> Path:
    """JPG pequeño del centro del clip. Se crea una vez por sesión."""
    if not destino.is_file():
        parcial = destino.with_name(f"{uuid.uuid4().hex}.jpg")
        r = _correr("ffmpeg", "-v", "error", "-nostdin", "-y", "-ss", "2", *SEGURO, "-i", str(video), "-map", "0:v:0",
                    "-vf", "scale=320:320:force_original_aspect_ratio=decrease", "-frames:v", "1", "-update", "1", str(parcial))
        if not parcial.is_file():  # clip de menos de 2 s
            r = _correr("ffmpeg", "-v", "error", "-nostdin", "-y", *SEGURO, "-i", str(video), "-map", "0:v:0",
                        "-vf", "scale=320:320:force_original_aspect_ratio=decrease", "-frames:v", "1", "-update", "1", str(parcial))
        if r.returncode or not parcial.is_file():
            parcial.unlink(missing_ok=True)
            raise ErrorUsuario("No se pudo leer el video de este clip.", "Vuelve a generarlo.", r.stderr)
        os.replace(parcial, destino)
    return destino


def limpiar_entradas(carpeta: Path, en_uso: set[str]) -> None:
    """Borra copias de imágenes que se eligieron y no llegaron a usarse. Los originales no están aquí."""
    for f in carpeta.iterdir():
        if COPIA.fullmatch(f.name) and f.name not in en_uso:
            f.unlink(missing_ok=True)


def sincronizar(ruta: Path) -> None:
    with ruta.open("r+b") as f:
        os.fsync(f.fileno())


def apartar(destino: Path) -> None:
    """Si ya hay un archivo con ese nombre, se conserva con otro: puede ser de una lista de trabajos que se dañó."""
    if destino.exists():
        os.replace(destino, destino.with_name(f"{destino.stem}-anterior-{uuid.uuid4().hex[:8]}{destino.suffix}"))


def guardar(origen: Path, destino: Path) -> None:
    """Escribe a disco y luego renombra: el destino nunca queda a medias."""
    destino.parent.mkdir(parents=True, exist_ok=True)
    if origen.stat().st_dev != destino.parent.stat().st_dev:  # otro disco: copiar y renombrar allí
        parcial = destino.with_name(destino.name + ".parcial")
        shutil.copyfile(origen, parcial)
        sincronizar(parcial)
        os.replace(parcial, destino)
        origen.unlink()
        return
    sincronizar(origen)
    os.replace(origen, destino)
