"""Descarga e instala lo que pide un manifiesto. Se puede cortar y repetir: continúa donde se quedó."""
from __future__ import annotations

import asyncio
import json
import logging
import os
import subprocess
import sys
from pathlib import Path

import psutil

from ..errores import ErrorUsuario
from ..rutas import RAIZ
from .base import Avisar

log = logging.getLogger("videoforja.instalador")


def leer_manifiesto(ruta: Path) -> dict:
    datos = json.loads(ruta.read_text(encoding="utf-8"))
    if (RAIZ / "python" / "python.exe").is_file():  # la aplicación instalada ya trae FFmpeg
        datos["archivos"] = [a for a in datos["archivos"] if a["destino"] != "motor/descargas/ffmpeg.zip"]
    return datos


def falta_visual_c() -> list[dict]:
    """Los motores usan bibliotecas de Microsoft que un Windows recién instalado puede no tener."""
    sistema = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32"
    if all((sistema / n).is_file() for n in ("msvcp140.dll", "msvcp140_1.dll", "vcruntime140_1.dll")):
        return []
    return [dict(causa="Faltan las bibliotecas de Visual C++ de Microsoft.",
                 que_hacer="Instálalas desde https://aka.ms/vs/17/release/vc_redist.x64.exe y vuelve a abrir VideoForja.")]


def licencias(manifiesto: dict) -> list[dict]:
    return [dict(nombre=a["nombre"], licencia=a["licencia"], bytes=a["bytes"], origen="/".join(a["url"].split("/")[2:5])) for a in manifiesto["archivos"]]


def descargado(archivos: list[dict], raiz: Path | None = None) -> tuple[int, int]:
    hecho = total = 0
    for a in archivos:
        destino = (raiz or RAIZ) / a["destino"]
        total += a["bytes"]
        for f in (destino, destino.with_name(destino.name + ".parcial")):
            try:
                hecho += min(f.stat().st_size, a["bytes"])
                break
            except OSError:
                continue
    return hecho, total


def por_descargar(archivos: list[dict], raiz: Path | None = None) -> int:
    hecho, total = descargado(archivos, raiz)
    return total - hecho


def modelos_completos(manifiesto: dict) -> bool:
    for a in manifiesto["archivos"]:
        f = RAIZ / a["destino"]
        if a["destino"].startswith("modelos/") and not (f.is_file() and f.stat().st_size == a["bytes"]):
            return False
    return True


def matar(pid: int) -> None:
    """También a los programas que abrió: un pip suelto seguiría escribiendo mientras se repite la instalación."""
    try:
        padre = psutil.Process(pid)
        for x in [*padre.children(recursive=True), padre]:
            x.kill()
    except psutil.NoSuchProcess:
        pass


async def instalar(manifiesto: Path, partes: list[str], avisar: Avisar) -> None:
    datos = leer_manifiesto(manifiesto)
    for guion, args, etapa in (("descargar.py", [str(manifiesto)], "Descargando y verificando"), ("instalar.py", partes, "Instalando los programas")):
        p = await asyncio.create_subprocess_exec(
            sys.executable, "-s", "-X", "utf8", "-u", str(RAIZ / "fase1" / guion), *args, cwd=RAIZ, stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, creationflags=subprocess.CREATE_NO_WINDOW,
            env={**os.environ, "PYTHONUTF8": "1"})
        ultimas: list[str] = []

        async def contar() -> None:
            while True:
                avisar(etapa, *(descargado(datos["archivos"]) if guion == "descargar.py" else ()))
                await asyncio.sleep(1)

        contador = asyncio.create_task(contar())
        try:
            async for linea in p.stdout:
                texto = linea.decode("utf-8", "replace").strip()
                ultimas = [*ultimas[-19:], texto]
                log.info("%s: %s", guion, texto)
            codigo = await p.wait()
        finally:
            contador.cancel()
            if p.returncode is None:
                matar(p.pid)
                await p.wait()
        if codigo:
            motivo = next((x.removeprefix("ERROR: ") for x in ultimas if x.startswith(("ERROR: ", "No hay espacio"))), "")
            raise ErrorUsuario(f"No se pudo completar la instalación. {motivo}".strip(),
                               "Revisa la conexión y el espacio en disco, y vuelve a instalar: continúa donde se quedó.", "\n".join(ultimas))
