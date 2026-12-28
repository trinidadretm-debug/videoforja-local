"""ComfyUI como proceso oculto: se deja abierto entre clips y se controla por HTTP y WebSocket."""
from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import socket
import subprocess
import time
import uuid
from pathlib import Path

import aiohttp
import psutil

from ..errores import Cancelado, ErrorUsuario, FaltaVRAM
from ..rutas import BASE_COMFY, COMFY
from .base import Avisar

log = logging.getLogger("videoforja.comfy")
FALTA_VRAM = re.compile(r"OutOfMemory|out of memory|Allocation on device", re.I)
SIN_RESPUESTA = 900  # s sin ningún mensaje antes de darlo por colgado


def _puerto_libre() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Comfy:
    def __init__(self, registros: Path):
        self.registros = registros
        self.proceso: subprocess.Popen | None = None
        self.args: list[str] = []
        self.url = ""
        self.registro: Path | None = None
        self.trabajo: str | None = None
        self.cancelado = False

    def _error(self, causa: str, detalle: str = "") -> ErrorUsuario:
        return ErrorUsuario(causa, f"Vuelve a intentarlo. Si se repite, revisa el registro {self.registro}.", detalle)

    async def _responde(self) -> bool:
        """Un proceso que se está cerrando todavía figura como vivo: solo vale si contesta."""
        if not self.proceso or self.proceso.poll() is not None:
            return False
        try:
            async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=10)) as s:
                async with s.get(self.url + "/api/system_stats") as r:
                    return r.status == 200
        except (aiohttp.ClientError, asyncio.TimeoutError, ConnectionError):
            return False

    async def abrir(self, args: list[str]) -> float:
        """Arranca el motor, o reutiliza el que ya está abierto con los mismos ajustes."""
        if self.args == args and await self._responde():
            return 0.0
        await self.cerrar()
        puerto = _puerto_libre()
        self.url, self.args = f"http://127.0.0.1:{puerto}", args
        self.registro = self.registros / f"{time.strftime('%Y%m%d-%H%M%S')}-comfyui-{puerto}.log"
        orden = [str(COMFY / "python_embeded" / "python.exe"), "-s", str(COMFY / "ComfyUI" / "main.py"),
                 "--listen", "127.0.0.1", "--port", str(puerto), "--base-directory", str(BASE_COMFY),
                 "--disable-auto-launch", "--offline", "--disable-metadata", *args]
        entorno = {**os.environ, "HF_HUB_OFFLINE": "1", "PYTHONUTF8": "1", "PYTHONUNBUFFERED": "1"}
        inicio = time.monotonic()
        with self.registro.open("ab") as salida:
            self.proceso = subprocess.Popen(orden, stdin=subprocess.DEVNULL, stdout=salida, stderr=subprocess.STDOUT,
                                            cwd=COMFY, env=entorno, creationflags=subprocess.CREATE_NO_WINDOW)
        try:
            async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=10)) as s:
                while True:
                    if self.cancelado:
                        raise Cancelado
                    if self.proceso.poll() is not None:
                        raise self._error("El motor de video se cerró al arrancar.")
                    if time.monotonic() - inicio > 300:
                        raise self._error("El motor de video no respondió en 5 minutos.")
                    try:
                        async with s.get(self.url + "/api/system_stats") as r:
                            if r.status == 200:
                                return round(time.monotonic() - inicio, 1)
                    except (aiohttp.ClientError, asyncio.TimeoutError):
                        pass
                    await asyncio.sleep(0.5)
        except BaseException:
            await self.cerrar()
            raise

    async def ejecutar(self, grafo: dict, avisar: Avisar, etapas: dict[str, str]) -> tuple[Path, dict]:
        cliente, tiempos = uuid.uuid4().hex, {}
        try:
            async with aiohttp.ClientSession() as s:
                async with s.ws_connect(f"{self.url}/ws?clientId={cliente}", max_msg_size=0) as ws:
                    async with s.post(self.url + "/api/prompt", json={"prompt": grafo, "client_id": cliente}) as r:
                        cuerpo = await r.json()
                        if r.status != 200:
                            raise self._error("El motor rechazó el flujo de generación.",
                                              json.dumps(cuerpo, ensure_ascii=False))
                    self.trabajo = id_ = cuerpo["prompt_id"]
                    if self.cancelado:  # se canceló antes de tener identificador
                        await self._interrumpir()
                    await self._seguir(ws, id_, avisar, etapas, tiempos)
                async with s.get(f"{self.url}/api/history/{id_}") as r:
                    salidas = (await r.json())[id_]["outputs"]
        except (aiohttp.ClientError, ConnectionError) as e:
            if self.cancelado:
                raise Cancelado from e
            await self.cerrar()
            raise self._error("El motor de video se cerró durante la generación.", repr(e)) from e
        finally:
            self.trabajo = None
        for nodo in salidas.values():
            for grupo in nodo.values():
                for a in grupo if isinstance(grupo, list) else []:
                    if isinstance(a, dict) and str(a.get("filename", "")).endswith(".mp4"):
                        return BASE_COMFY / "output" / a.get("subfolder", "") / a["filename"], tiempos
        raise self._error("El motor terminó sin guardar un video.")

    async def _seguir(self, ws, id_: str, avisar: Avisar, etapas: dict[str, str], tiempos: dict) -> None:
        nodo, inicio = None, time.monotonic()

        def cerrar_nodo() -> None:
            if nodo:
                tiempos[nodo] = round(time.monotonic() - inicio, 1)

        while True:
            try:
                m = await ws.receive(timeout=SIN_RESPUESTA)
            except asyncio.TimeoutError:
                await self.cerrar()
                raise self._error("El motor de video dejó de responder.") from None
            if m.type in (aiohttp.WSMsgType.CLOSE, aiohttp.WSMsgType.CLOSING, aiohttp.WSMsgType.CLOSED,
                          aiohttp.WSMsgType.ERROR):
                if self.cancelado:
                    raise Cancelado
                await self.cerrar()
                raise self._error("El motor de video se cerró durante la generación.")
            if m.type != aiohttp.WSMsgType.TEXT:
                continue
            ev = json.loads(m.data)
            tipo, d = ev["type"], ev.get("data") or {}
            if d.get("prompt_id") not in (None, id_):
                continue
            if tipo == "executing":
                cerrar_nodo()
                nodo, inicio = d.get("node"), time.monotonic()
                if nodo is None:
                    return
                avisar(etapas.get(nodo, "Preparando"))
            elif tipo == "progress":
                avisar(etapas.get(d.get("node"), "Generando"), d["value"], d["max"])
            elif tipo == "execution_success":
                cerrar_nodo()
                return
            elif tipo == "execution_interrupted":
                raise Cancelado
            elif tipo == "execution_error":
                detalle = f"{d.get('node_id')}: {d.get('exception_type')}: {d.get('exception_message')}"
                if FALTA_VRAM.search(detalle):
                    raise FaltaVRAM(detalle)
                raise self._error("El motor de video falló al generar.", detalle)

    async def _interrumpir(self) -> None:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=5)) as s:
            async with s.post(self.url + "/api/interrupt", json={"prompt_id": self.trabajo}):
                pass

    async def cancelar(self) -> None:
        """Pide parar; si en 15 s no lo hizo, cierra el motor."""
        self.cancelado = True
        if not self.trabajo:
            return
        id_ = self.trabajo
        try:
            await self._interrumpir()
        except (aiohttp.ClientError, asyncio.TimeoutError):
            log.warning("El motor no aceptó la cancelación")
        for _ in range(60):
            if self.trabajo != id_:
                return
            await asyncio.sleep(0.25)
        log.warning("El motor no paró en 15 s: se cierra")
        await self.cerrar()

    async def cerrar(self) -> None:
        p, self.proceso = self.proceso, None
        if not p or p.poll() is not None:
            return
        try:
            padre = psutil.Process(p.pid)
            for x in [*padre.children(recursive=True), padre]:
                x.kill()
        except (psutil.NoSuchProcess, psutil.AccessDenied):  # ya se estaba cerrando
            pass
        await asyncio.to_thread(p.wait, 20)
