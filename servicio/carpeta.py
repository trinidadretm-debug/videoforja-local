"""Dónde se guardan los videos nuevos. Sin elegir nada, en la carpeta de datos. Los que ya existen no se mueven."""
from __future__ import annotations

import uuid
from pathlib import Path

from .bd import BaseDatos
from .errores import ErrorUsuario
from .medios.archivos import de_red
from .rutas import RAIZ, Datos

CLAVE = "carpeta_videos"


def elegida(bd: BaseDatos) -> Path | None:
    f = bd.con.execute("SELECT valor FROM ajustes WHERE clave=?", (CLAVE,)).fetchone()
    return Path(f["valor"]) if f and f["valor"] else None


def ver(bd: BaseDatos, datos: Datos) -> dict:
    c = elegida(bd)
    return dict(tipo="carpeta", ruta=str(c or datos.exportados), elegida=bool(c), disponible=c is None or c.is_dir())


def elegir(bd: BaseDatos, datos: Datos, ruta: str | None) -> None:
    valor = "" if ruta is None else str(_validar(ruta, datos))
    with bd.cambio() as c:
        c.execute("INSERT INTO ajustes VALUES(?,?) ON CONFLICT(clave) DO UPDATE SET valor=excluded.valor", (CLAVE, valor))


def _validar(ruta: str, datos: Datos) -> Path:
    mal = lambda causa: ErrorUsuario(causa, "Elige otra carpeta de este equipo.")
    if de_red(ruta) or "\0" in ruta or not Path(ruta).is_absolute() or not Path(ruta).is_dir():
        raise mal("No se encontró esa carpeta en este equipo.")
    c = Path(ruta).resolve()
    if de_red(str(c)):
        raise mal("La carpeta debe estar en un disco de este equipo.")
    if c.is_relative_to(datos.raiz) or c.is_relative_to(RAIZ):
        raise mal("Esa carpeta es interna de VideoForja.")
    if len(str(c)) > 150:  # con el nombre del video se pasaría de lo que admite Windows
        raise mal("La ruta de esa carpeta es demasiado larga.")
    prueba = c / f".videoforja-{uuid.uuid4().hex}"
    try:
        prueba.write_bytes(b"x")
        prueba.unlink()
    except OSError:
        raise mal("Windows no permite guardar en esa carpeta.") from None
    return c
