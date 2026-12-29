"""Arranque: python -m servicio [--puerto N]. Escribe datos/servicio.json con el puerto y la clave."""
from __future__ import annotations

import argparse
import json
import logging
import msvcrt
import os
import secrets
import socket
import sys
import threading
from logging.handlers import RotatingFileHandler
from typing import Callable

import uvicorn

from .api import crear_app
from .equipo import atar_procesos_hijos
from .motores.base import VideoEngine
from .motores.con_comfy import limpiar_restos
from .motores.kandinsky6 import Kandinsky6
from .motores.ltx23 import Ltx23
from .rutas import Datos, reparar_mudanza

log = logging.getLogger("videoforja")


def motores_reales(datos: Datos) -> list[VideoEngine]:
    limpiar_restos()
    return [Ltx23(datos.registros), Kandinsky6(datos.registros)]


def principal(crear_motores: Callable[[Datos], list[VideoEngine]] = motores_reales,
              **opciones) -> int:
    p = argparse.ArgumentParser(prog="servicio", description="Servicio local de VideoForja")
    p.add_argument("--puerto", type=int, default=0, help="0 elige uno libre")
    p.add_argument("--origen", action="append", default=[], help="origen web permitido, además del de la app")
    p.add_argument("--con-app", action="store_true", help="se apaga en orden cuando la app cierra la entrada estándar")
    a = p.parse_args()
    datos = Datos()
    bloqueo = datos.bloqueo.open("a+b")
    try:
        bloqueo.seek(0)
        msvcrt.locking(bloqueo.fileno(), msvcrt.LK_NBLCK, 1)  # Windows lo suelta aunque el proceso muera
    except OSError:
        print("VideoForja ya está abierto con esta carpeta de datos.", file=sys.stderr)
        return 3
    registro = RotatingFileHandler(datos.registros / "servicio.log", maxBytes=5 * 2**20, backupCount=3, encoding="utf-8")
    logging.basicConfig(level=logging.INFO, handlers=[registro, logging.StreamHandler()],
                        format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    atar_procesos_hijos()
    reparar_mudanza()
    toma = socket.socket()
    try:
        toma.bind(("127.0.0.1", a.puerto))
    except OSError as e:
        log.error("No se pudo usar el puerto %s: %s", a.puerto, e)
        return 4
    token = secrets.token_urlsafe(32)
    app = crear_app(datos, crear_motores(datos), token, lambda: setattr(servidor, "should_exit", True),
                    origenes=a.origen, **opciones)
    servidor = uvicorn.Server(uvicorn.Config(app, log_config=None, access_log=False, timeout_graceful_shutdown=5,
                                             ws="websockets-sansio", server_header=False))
    if a.con_app:  # la entrada se cierra sola si la app termina, también a la fuerza
        def vigilar() -> None:
            while os.read(0, 1024):
                pass
            servidor.should_exit = True
        threading.Thread(target=vigilar, daemon=True).start()
    temporal = datos.conexion.with_suffix(".parcial")
    temporal.write_text(json.dumps(dict(puerto=toma.getsockname()[1], token=token, pid=os.getpid())), encoding="utf-8")
    os.replace(temporal, datos.conexion)
    log.info("Servicio en http://127.0.0.1:%s", toma.getsockname()[1])
    try:
        servidor.run(sockets=[toma])
    finally:
        datos.conexion.unlink(missing_ok=True)
    return 0 if servidor.started else 1


if __name__ == "__main__":
    sys.exit(principal())
