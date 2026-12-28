"""Proyectos del editor. Cada cambio se guarda en el momento y se conservan las diez últimas versiones."""
from __future__ import annotations

import base64
import binascii
import hashlib
import os
import re
import time
from fractions import Fraction

from ..bd import BaseDatos
from ..errores import ErrorUsuario
from ..medios.archivos import sincronizar
from ..rutas import Datos
from ..union.almacen import ahora
from .documento import Documento

VERSIONES = 10
JUNTAS = 60  # los cambios hechos dentro de este tiempo forman una sola versión
MAX_PNG = 20 * 2**20
TITULO = re.compile(r"[0-9a-f]{64}")


class Proyectos:
    def __init__(self, bd: BaseDatos, datos: Datos):
        self.bd, self.datos = bd, datos

    def _fila(self, id_: int):
        f = self.bd.con.execute("SELECT * FROM proyectos WHERE id=? AND oculto=0", (id_,)).fetchone()
        if not f:
            raise ErrorUsuario("Ese proyecto no existe.", "Elige otro de la lista.", codigo=404)
        return f

    def lista(self) -> list[dict]:
        filas = self.bd.con.execute("SELECT id,nombre,actualizado,doc FROM proyectos WHERE oculto=0 ORDER BY actualizado DESC, id DESC")
        salida = []
        for f in filas.fetchall():
            d = Documento.model_validate_json(f["doc"])
            salida.append(dict(id=f["id"], nombre=f["nombre"], actualizado=f["actualizado"], clips=len(d.clips),
                               duracion=float(d.total / Fraction(d.fps))))
        return salida

    def crear(self, nombre: str, doc: Documento) -> int:
        with self.bd.cambio() as c:
            id_ = c.execute("INSERT INTO proyectos(nombre,creado,actualizado,doc) VALUES(?,?,?,?)",
                            (nombre, ahora(), ahora(), doc.model_dump_json())).lastrowid
            self._version(c, id_, doc.model_dump_json())
        return id_

    def abrir(self, id_: int) -> dict:
        f = self._fila(id_)
        return dict(id=f["id"], nombre=f["nombre"], doc=Documento.model_validate_json(f["doc"]).model_dump())

    def documento(self, id_: int) -> Documento:
        return Documento.model_validate_json(self._fila(id_)["doc"])

    def _version(self, c, id_: int, doc: str) -> None:
        """La versión más nueva reúne los cambios seguidos; al pasar un minuto desde que empezó, se abre otra."""
        t = time.time()
        filas = c.execute("SELECT id,momento FROM versiones WHERE proyecto=? ORDER BY id DESC", (id_,)).fetchall()
        # La primera es el punto de partida: no se junta con lo que venga después.
        if len(filas) > 1 and 0 <= t - filas[0]["momento"] < JUNTAS:
            c.execute("UPDATE versiones SET doc=?, fecha=? WHERE id=?", (doc, ahora(), filas[0]["id"]))
            return
        c.execute("INSERT INTO versiones(proyecto,momento,fecha,doc) VALUES(?,?,?,?)", (id_, t, ahora(), doc))
        for f in filas[VERSIONES - 1:]:
            c.execute("DELETE FROM versiones WHERE id=?", (f["id"],))

    def guardar(self, id_: int, doc: Documento) -> str:
        self._fila(id_)
        with self.bd.cambio() as c:
            c.execute("UPDATE proyectos SET doc=?, actualizado=? WHERE id=?", (doc.model_dump_json(), ahora(), id_))
            self._version(c, id_, doc.model_dump_json())
        return ahora()

    def nombrar(self, id_: int, nombre: str) -> None:
        self._fila(id_)
        with self.bd.cambio() as c:
            c.execute("UPDATE proyectos SET nombre=? WHERE id=?", (nombre, id_))

    def ocultar(self, id_: int, si: bool) -> None:
        with self.bd.cambio() as c:
            if not c.execute("UPDATE proyectos SET oculto=? WHERE id=?", (int(si), id_)).rowcount:
                raise ErrorUsuario("Ese proyecto no existe.", "Actualiza la lista.", codigo=404)

    def versiones(self, id_: int) -> list[dict]:
        self._fila(id_)
        filas = self.bd.con.execute("SELECT id,fecha,doc FROM versiones WHERE proyecto=? ORDER BY id DESC", (id_,)).fetchall()
        docs = [(f, Documento.model_validate_json(f["doc"])) for f in filas]
        return [dict(id=f["id"], fecha=f["fecha"], clips=len(d.clips), duracion=float(d.total / Fraction(d.fps)), doc=d.model_dump()) for f, d in docs]

    # --- títulos: la app los dibuja con la misma letra que se ve en la vista previa ---
    def guardar_titulo(self, png: str) -> str:
        mal = ErrorUsuario("No se pudo preparar un título.", "Cambia su texto o su tamaño y vuelve a exportar.")
        try:
            b = base64.b64decode(png, validate=True)
        except (binascii.Error, ValueError):
            raise mal
        if len(b) > MAX_PNG or b[:8] != b"\x89PNG\r\n\x1a\n" or b[12:16] != b"IHDR" or b[-8:-4] != b"IEND":
            raise mal
        if not all(1 <= int.from_bytes(b[i:i + 4], "big") <= 8192 for i in (16, 20)):
            raise mal
        id_ = hashlib.sha256(b).hexdigest()
        destino = self.datos.titulos / f"{id_}.png"
        if not destino.is_file():
            parcial = destino.with_suffix(".parcial")
            parcial.write_bytes(b)
            sincronizar(parcial)
            os.replace(parcial, destino)
        return id_

    def titulo(self, id_: str):
        ruta = self.datos.titulos / f"{id_}.png"
        if not TITULO.fullmatch(id_) or not ruta.is_file():
            raise ErrorUsuario("Falta la imagen de un título.", "Abre el proyecto y vuelve a exportarlo.", codigo=409)
        return ruta
