"""Reconoce en una carpeta los archivos de un manifiesto que la persona ya tiene, para no descargarlos otra vez.

Se reconocen por su contenido (tamaño y SHA-256), no por el nombre. Los originales solo se leen.
"""
from __future__ import annotations

import asyncio
import hashlib
import logging
import os
import shutil
import threading
from dataclasses import dataclass, field
from pathlib import Path

from ..errores import ErrorUsuario
from ..medios.archivos import de_red
from .base import Avisar

log = logging.getLogger("videoforja.aprovechar")
BLOQUE = 4 * 2**20
GRANDE = 10**6  # nombres como config.json se repiten en muchos programas: solo se avisa de los grandes


class _Parar(Exception):
    pass


@dataclass
class _Avance:
    etapa: str = "Buscando en la carpeta"
    paso: int = 0
    de: int = 0
    parar: threading.Event = field(default_factory=threading.Event)

    def leer(self, origen: Path, copia: Path | None = None) -> str:
        """SHA-256 de lo leído; con `copia`, además lo escribe."""
        h = hashlib.sha256()
        with origen.open("rb") as f, (copia.open("wb") if copia else open(os.devnull, "wb")) as sale:
            while trozo := f.read(BLOQUE):
                if self.parar.is_set():
                    raise _Parar
                h.update(trozo)
                sale.write(trozo)
                self.paso += len(trozo)
            if copia:
                sale.flush()
                os.fsync(sale.fileno())
        return h.hexdigest()


def validar_carpeta(ruta: str) -> Path:
    if de_red(ruta) or "\0" in ruta or not Path(ruta).is_absolute() or not Path(ruta).is_dir():
        raise ErrorUsuario("No se encontró esa carpeta en este equipo.", "Elige la carpeta donde tienes los modelos descargados.")
    return Path(ruta)


def _falta(a: dict, raiz: Path) -> bool:
    f = raiz / a["destino"]
    return not (f.is_file() and f.stat().st_size == a["bytes"])


def _nombres(a: dict) -> set[str]:
    return {Path(a["destino"]).name.lower(), a["url"].split("/")[-1].lower()}


def _colocar(origen: Path, a: dict, raiz: Path, av: _Avance) -> None:
    destino = raiz / a["destino"]
    destino.parent.mkdir(parents=True, exist_ok=True)
    nuevo = destino.with_name(destino.name + ".copia")
    nuevo.unlink(missing_ok=True)
    try:
        try:
            os.link(origen, nuevo)  # en el mismo disco no ocupa más espacio, y sobrevive si se borra el original
        except OSError:
            if shutil.disk_usage(raiz).free < a["bytes"] + 2**30:
                raise ErrorUsuario(f"No hay espacio para copiar {a['nombre']}.", "Libera espacio en el disco de VideoForja y vuelve a elegir la carpeta.") from None
            av.etapa, av.de = f"Copiando {a['nombre']}", av.de + a["bytes"]
            if av.leer(origen, nuevo) != a["sha256"]:
                raise ErrorUsuario(f"La copia de {a['nombre']} salió dañada.", "Revisa el disco y vuelve a elegir la carpeta.")
        os.replace(nuevo, destino)
    finally:
        nuevo.unlink(missing_ok=True)
    destino.with_name(destino.name + ".sha256").write_text(a["sha256"])
    destino.with_name(destino.name + ".parcial").unlink(missing_ok=True)  # la descarga a medias ya no hace falta


def _buscar(archivos: list[dict], carpeta: Path, raiz: Path, av: _Avance) -> dict:
    faltan = [a for a in archivos if _falta(a, raiz)]
    tamanos, nombres = {a["bytes"] for a in faltan}, {n for a in faltan if a["bytes"] >= GRANDE for n in _nombres(a)}
    candidatos: dict[Path, int] = {}
    parecidos: set[Path] = set()
    vistos, pendientes = 0, [str(carpeta)]
    while pendientes:
        if av.parar.is_set():
            raise _Parar
        av.etapa = f"Buscando en la carpeta, {vistos} archivos vistos"
        try:
            hay = list(os.scandir(pendientes.pop()))
        except OSError:
            continue
        for x in hay:
            try:
                if x.is_dir(follow_symlinks=False):
                    if not x.is_junction():
                        pendientes.append(x.path)
                    continue
                vistos += 1
                bytes_, parecido = x.stat().st_size, x.name.lower() in nombres  # sin abrir cada archivo: puede haber cientos de miles
                if bytes_ not in tamanos and not parecido:
                    continue
                f = Path(x.path).resolve(strict=True)  # la caché de Hugging Face usa enlaces
                if not f.is_file() or de_red(str(f)):
                    continue
            except OSError:
                continue
            if bytes_ in tamanos:
                candidatos[f] = bytes_
            if parecido:
                parecidos.add(f)
    av.de = sum(candidatos.values())
    encontrados = []
    for f, bytes_ in candidatos.items():
        posibles = [a for a in faltan if a["bytes"] == bytes_]
        if not posibles:
            av.paso += bytes_
            continue
        av.etapa = f"Comprobando {f.name}"
        try:
            suma = av.leer(f)
        except OSError as e:
            log.warning("No se pudo leer %s: %s", f, e)
            continue
        for a in [a for a in posibles if a["sha256"] == suma]:
            try:
                _colocar(f, a, raiz, av)
            except OSError as e:
                raise ErrorUsuario(f"No se pudo guardar {a['nombre']}.", "Revisa que el disco de VideoForja tenga espacio y vuelve a intentarlo.", str(e)) from e
            log.info("Aprovechado: %s <- %s", a["destino"], f)
            faltan.remove(a)
            encontrados.append(a["nombre"])
            parecidos.discard(f)
    pendientes = {n for a in faltan if a["bytes"] >= GRANDE for n in _nombres(a)}
    return dict(encontrados=encontrados, faltan=[a["nombre"] for a in faltan], distintos=sorted({f.name for f in parecidos if f.name.lower() in pendientes})[:5])


async def aprovechar(archivos: list[dict], carpeta: Path, raiz: Path, avisar: Avisar) -> dict:
    av = _Avance()
    tarea = asyncio.create_task(asyncio.to_thread(_buscar, archivos, carpeta, raiz, av))
    try:
        while not tarea.done():
            avisar(av.etapa, *((av.paso, av.de) if av.de else ()))
            await asyncio.wait([tarea], timeout=0.5)
        return tarea.result()
    finally:
        av.parar.set()
        await asyncio.gather(tarea, return_exceptions=True)
