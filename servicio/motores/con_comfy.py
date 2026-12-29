"""Lo común a los modelos que se ejecutan con ComfyUI."""
from __future__ import annotations

import asyncio
import shutil
import uuid
from pathlib import Path
from typing import Callable

from ..rutas import BASE_COMFY, COMFY
from . import instalador
from .base import Avisar, Generado, Peticion, VideoEngine
from .comfy import Comfy


def limpiar_restos() -> None:
    """Borra lo que dejó a medias una generación cortada; solo archivos creados por la aplicación."""
    for carpeta in ("output", "input"):
        for f in (BASE_COMFY / carpeta).glob("videoforja-*"):
            f.unlink(missing_ok=True)


class ConComfy(VideoEngine):
    manifiesto: Path
    etapas: dict[str, str]
    argumentos: tuple[str, ...] = ()  # para abrir ComfyUI
    flujo: Callable[[Peticion, int, str, str | None], dict]  # (petición, mosaico, prefijo, imagen) -> nodos

    def __init__(self, registros: Path):
        self.comfy = Comfy(registros)

    def licencias(self) -> list[dict]:
        return instalador.licencias(instalador.leer_manifiesto(self.manifiesto))

    def archivos(self) -> list[dict]:
        return instalador.leer_manifiesto(self.manifiesto)["archivos"]

    def check_requirements(self, equipo: dict) -> list[dict]:
        faltas = instalador.falta_visual_c()
        if equipo["marca"] != "NVIDIA":
            faltas.append(dict(causa=f"Este modelo necesita una GPU NVIDIA y se detectó: {equipo['gpu']}.",
                               que_hacer="Usa un equipo con GPU NVIDIA de 8 GB o más."))
        elif (equipo["vram_total_mib"] or 0) < 7500:
            faltas.append(dict(causa="La GPU tiene menos de 8 GB de VRAM.",
                               que_hacer="Usa una GPU de 8 GB o más."))
        m = instalador.leer_manifiesto(self.manifiesto)
        con_modelos = instalador.modelos_completos(m)
        completo = (con_modelos
                    and (COMFY / "python_embeded" / "python.exe").is_file()
                    and all((BASE_COMFY / "custom_nodes" / n["nombre"] / ".commit").is_file() for n in m["nodos"]))
        if con_modelos and not completo:
            faltas.append(dict(causa="Los modelos ya están. Falta instalar ComfyUI, el programa que los usa.",
                               que_hacer="Pulsa Instalar en Modelos: no se vuelven a descargar los modelos.", instalar=True))
        elif not completo:
            faltas.append(dict(causa="El modelo no está instalado o está incompleto.",
                               que_hacer="Instálalo; la descarga continúa donde se quedó.", instalar=True))
        return faltas

    async def install(self, avisar: Avisar) -> None:
        await self.unload()
        await instalador.instalar(self.manifiesto, [self.manifiesto.stem], avisar)

    async def generate(self, p: Peticion, nivel: int, avisar: Avisar) -> Generado:
        self.comfy.cancelado = False
        avisar("Abriendo el motor")
        arranque = await self.comfy.abrir([*self.argumentos, *(["--vram-headroom", "1.5"] if nivel else [])])
        nombre, copia = f"videoforja-{uuid.uuid4().hex}", None
        try:
            if p.imagen:
                copia = BASE_COMFY / "input" / f"{nombre}{p.imagen.suffix.lower()}"
                await asyncio.to_thread(shutil.copyfile, p.imagen, copia)
            grafo = self.flujo(p, 192 if nivel else 256, nombre, copia.name if copia else None)
            archivo, tiempos = await self.comfy.ejecutar(grafo, avisar, self.etapas)
        finally:
            if copia:
                copia.unlink(missing_ok=True)
        return Generado(archivo, {"arranque": arranque, **tiempos})

    def abierto(self) -> bool:
        return self.comfy.proceso is not None and self.comfy.proceso.poll() is None

    async def cancel(self) -> None:
        await self.comfy.cancelar()

    async def unload(self) -> None:
        await self.comfy.cerrar()
