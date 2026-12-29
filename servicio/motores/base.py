"""Interfaz común de los modelos de video."""
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Callable

from ..rutas import RAIZ

Avisar = Callable[..., None]  # avisar(etapa, paso=None, de=None)


@dataclass(frozen=True)
class Peticion:
    ve: str
    oye: str
    ancho: int
    alto: int
    fotogramas: int
    semilla: int
    imagen: Path | None = None
    dice: str = ""  # palabras exactas que se dicen en este clip


@dataclass
class Generado:
    archivo: Path
    tiempos: dict[str, float] = field(default_factory=dict)


class VideoEngine(ABC):
    id: str
    nombre: str
    fps: float
    fotogramas_por_clip: int
    vram_libre_mib: int = 0  # con menos VRAM libre al empezar, se avisa de que irá lento
    con_sonido: bool
    con_imagen_inicial: bool
    habla_espanol: bool = False  # si dice bien, en español, las palabras que se le dan
    multiplo: int = 16  # el ancho y el alto tienen que ser múltiplos de este número
    raiz: Path = RAIZ  # de donde cuelgan los destinos de `archivos`
    tamanos: dict[tuple[str, str], tuple[int, int]]  # (formato, calidad) -> (ancho, alto)

    @abstractmethod
    def check_requirements(self, equipo: dict) -> list[dict]:
        """Lo que impide usar el modelo: lista de {causa, que_hacer}. Vacía si está listo.

        `instalar=True` marca lo que se arregla instalando."""

    def limites(self) -> list[str]:
        """Restricciones de licencia que hay que leer antes de descargar."""
        return []

    @abstractmethod
    def licencias(self) -> list[dict]: ...

    def archivos(self) -> list[dict]:
        """Lo que se descarga, como en los manifiestos. Se puede aprovechar si la persona ya lo tiene."""
        return []

    @abstractmethod
    async def install(self, avisar: Avisar) -> None:
        """Avisa con avisar(etapa, bytes_hechos, bytes_totales). Se puede cortar y repetir."""

    @abstractmethod
    async def generate(self, peticion: Peticion, nivel: int, avisar: Avisar) -> Generado:
        """Genera un clip. Lanza FaltaVRAM, Cancelado o ErrorUsuario."""

    @abstractmethod
    async def cancel(self) -> None: ...

    def abierto(self) -> bool:
        """True si el modelo ya ocupa memoria."""
        return False

    @abstractmethod
    async def unload(self) -> None:
        """Libera la VRAM y la RAM."""

    def ajustar(self, p: Peticion, nivel: int) -> tuple[Peticion, str | None]:
        """Nivel 0: lo pedido. 1: más descarga a la RAM. 2: además, menor resolución."""
        if nivel == 0:
            return p, None
        if nivel == 1:
            return p, "Faltó VRAM: se pasó más parte del modelo a la RAM."
        ancho, alto = (max(256, int(n * 0.75) // self.multiplo * self.multiplo) for n in (p.ancho, p.alto))
        return (replace(p, ancho=ancho, alto=alto),
                f"Faltó VRAM otra vez: se bajó la resolución a {ancho} x {alto}.")
