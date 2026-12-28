"""SQLite en modo WAL con escritura completa a disco en cada cambio."""
from __future__ import annotations

import logging
import os
import sqlite3
import threading
import time
from contextlib import contextmanager
from pathlib import Path

log = logging.getLogger("videoforja.bd")

MIGRACIONES = [
    """
    CREATE TABLE trabajos(
      id INTEGER PRIMARY KEY AUTOINCREMENT, orden INTEGER NOT NULL, creado TEXT NOT NULL, actualizado TEXT NOT NULL,
      estado TEXT NOT NULL CHECK(estado IN('en_cola','generando','interrumpido','terminado','error','cancelado')),
      motor TEXT NOT NULL, modo TEXT NOT NULL CHECK(modo IN('texto','imagen')), ve TEXT NOT NULL, oye TEXT NOT NULL,
      imagen TEXT, formato TEXT NOT NULL, calidad TEXT NOT NULL, ancho INTEGER NOT NULL, alto INTEGER NOT NULL,
      duracion REAL NOT NULL, fotogramas INTEGER NOT NULL, nivel INTEGER NOT NULL DEFAULT 0,
      cambios TEXT NOT NULL DEFAULT '[]', error TEXT);
    CREATE INDEX trabajos_estado ON trabajos(estado, orden);
    CREATE TABLE clips(
      id INTEGER PRIMARY KEY AUTOINCREMENT, trabajo INTEGER NOT NULL REFERENCES trabajos(id) ON DELETE CASCADE,
      indice INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 1, semilla INTEGER NOT NULL,
      estado TEXT NOT NULL CHECK(estado IN('pendiente','generando','terminado','error','cancelado')),
      resultado TEXT, error TEXT, UNIQUE(trabajo, indice));
    CREATE TABLE mediciones(
      id INTEGER PRIMARY KEY AUTOINCREMENT, fecha TEXT NOT NULL, motor TEXT NOT NULL, gpu TEXT NOT NULL,
      ancho INTEGER NOT NULL, alto INTEGER NOT NULL, fotogramas INTEGER NOT NULL, con_imagen INTEGER NOT NULL,
      segundos REAL NOT NULL, vram_mib INTEGER, ram_mib INTEGER NOT NULL, temperatura INTEGER);
    CREATE TABLE ajustes(clave TEXT PRIMARY KEY, valor TEXT NOT NULL);
    """,
    "ALTER TABLE trabajos ADD COLUMN oculto INTEGER NOT NULL DEFAULT 0;",
    """
    CREATE TABLE medios(
      id INTEGER PRIMARY KEY AUTOINCREMENT, ruta TEXT NOT NULL, bytes INTEGER NOT NULL, fecha INTEGER NOT NULL,
      clip TEXT, sonda TEXT NOT NULL);
    CREATE TABLE union_actual(id INTEGER PRIMARY KEY CHECK(id=1), datos TEXT NOT NULL);
    CREATE TABLE exportaciones(
      id INTEGER PRIMARY KEY AUTOINCREMENT, creado TEXT NOT NULL,
      estado TEXT NOT NULL CHECK(estado IN('en_cola','exportando','guardando','terminada','error','cancelada','interrumpida')),
      trabajo INTEGER REFERENCES trabajos(id), peticion TEXT NOT NULL, destino TEXT NOT NULL,
      resultado TEXT, error TEXT, oculta INTEGER NOT NULL DEFAULT 0);
    """,
    """
    CREATE TABLE proyectos(
      id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL, creado TEXT NOT NULL, actualizado TEXT NOT NULL,
      doc TEXT NOT NULL, oculto INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE versiones(
      id INTEGER PRIMARY KEY AUTOINCREMENT, proyecto INTEGER NOT NULL REFERENCES proyectos(id) ON DELETE CASCADE,
      momento REAL NOT NULL, fecha TEXT NOT NULL, doc TEXT NOT NULL);
    CREATE INDEX versiones_proyecto ON versiones(proyecto, id);
    """,
    "ALTER TABLE trabajos ADD COLUMN dice TEXT NOT NULL DEFAULT '';",
]


def _abrir(ruta: Path) -> sqlite3.Connection:
    con = sqlite3.connect(ruta, isolation_level=None, check_same_thread=False, timeout=10)
    try:
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA journal_mode=WAL")
        con.execute("PRAGMA synchronous=FULL")  # un corte de luz no pierde cambios ya confirmados
        con.execute("PRAGMA foreign_keys=ON")
        estado = con.execute("PRAGMA quick_check").fetchone()[0]
        if estado != "ok":
            raise sqlite3.DatabaseError(estado)
    except BaseException:
        con.close()
        raise
    return con


class Filas:
    """Lo que devuelve una orden, ya leído: nadie sigue usando la conexión después de soltarla."""

    def __init__(self, cursor: sqlite3.Cursor):
        self.filas = iter(cursor.fetchall())
        self.lastrowid, self.rowcount = cursor.lastrowid, cursor.rowcount

    def __iter__(self):
        return self.filas

    def fetchone(self) -> sqlite3.Row | None:
        return next(self.filas, None)

    def fetchall(self) -> list[sqlite3.Row]:
        return list(self.filas)


class Conexion:
    """La usan varios hilos: cada orden, y cada transacción entera, espera a que acabe la anterior."""

    def __init__(self, con: sqlite3.Connection):
        self.con, self.turno = con, threading.RLock()

    def execute(self, sql: str, datos=()) -> Filas:
        with self.turno:
            return Filas(self.con.execute(sql, datos))

    def executemany(self, sql: str, datos) -> None:
        with self.turno:
            self.con.executemany(sql, datos)


class BaseDatos:
    def __init__(self, ruta: Path):
        self.ruta, self.respaldo = ruta, ruta.with_name(ruta.stem + ".respaldo.sqlite3")
        self.aviso: str | None = None
        try:
            con = _abrir(ruta)
        except sqlite3.OperationalError:
            raise  # bloqueada o sin permisos: no es un daño, no se toca
        except sqlite3.DatabaseError as e:
            con = self._restaurar(e)
        self.con = Conexion(con)
        self._migrar()
        self._respaldar()

    def _restaurar(self, motivo: Exception) -> sqlite3.Connection:
        """Aparta la base dañada, sin borrarla, y recupera la última copia válida."""
        marca = time.strftime("%Y%m%d-%H%M%S")
        for sufijo in ("", "-wal", "-shm"):
            f = Path(str(self.ruta) + sufijo)
            if f.exists():
                os.replace(f, f"{self.ruta}.danada-{marca}{sufijo}")
        log.error("Base de datos dañada (%s); apartada como .danada-%s", motivo, marca)
        if self.respaldo.exists():
            try:
                copia = _abrir(self.respaldo)
                nueva = sqlite3.connect(self.ruta)
                copia.backup(nueva)
                nueva.close()
                copia.close()
                self.aviso = "La lista de trabajos estaba dañada y se recuperó la copia del último arranque."
                return _abrir(self.ruta)
            except sqlite3.DatabaseError as e:
                log.error("La copia tampoco es válida: %s", e)
                self.ruta.unlink(missing_ok=True)
        self.aviso = "La lista de trabajos estaba dañada y se creó una nueva. Los videos siguen en la carpeta de clips."
        return _abrir(self.ruta)

    def _migrar(self) -> None:
        version = self.con.execute("PRAGMA user_version").fetchone()[0]
        if version > len(MIGRACIONES):
            raise RuntimeError("La base de datos es de una versión más nueva de VideoForja.")
        for n, sql in enumerate(MIGRACIONES[version:], version + 1):
            self.con.con.executescript(f"BEGIN; {sql} PRAGMA user_version={n}; COMMIT;")

    def _respaldar(self) -> None:
        temporal = self.respaldo.with_name(self.respaldo.name + ".parcial")
        temporal.unlink(missing_ok=True)
        copia = sqlite3.connect(temporal)
        self.con.con.backup(copia)
        copia.close()
        os.replace(temporal, self.respaldo)

    @contextmanager
    def cambio(self):
        """Transacción: o se guardan todos los cambios o ninguno."""
        with self.con.turno:
            self.con.execute("BEGIN IMMEDIATE")
            try:
                yield self.con
            except BaseException:
                self.con.execute("ROLLBACK")
                raise
            self.con.execute("COMMIT")

    def cerrar(self) -> None:
        with self.con.turno:
            self.con.con.close()
