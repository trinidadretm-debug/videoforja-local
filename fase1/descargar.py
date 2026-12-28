"""Descarga los archivos del manifiesto: reanuda, verifica SHA-256 y renombra al final.

Uso: python fase1/descargar.py [ruta_del_manifiesto]
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
BLOQUE = 4 * 1024 * 1024
HOSTS_PERMITIDOS = ("https://huggingface.co/", "https://github.com/")


class ErrorDescarga(Exception):
    """Error que se puede mostrar tal cual a la persona."""


def destino_seguro(raiz: Path, relativo: str) -> Path:
    ruta = (raiz / relativo).resolve()
    if not ruta.is_relative_to(raiz.resolve()):
        raise ErrorDescarga(f"El manifiesto apunta fuera del proyecto: {relativo}")
    return ruta


def sha256(ruta: Path) -> str:
    h = hashlib.sha256()
    with ruta.open("rb") as f:
        while trozo := f.read(BLOQUE):
            h.update(trozo)
    return h.hexdigest()


def _bajar_tramo(url: str, parcial: Path, total: int, nombre: str = "") -> None:
    hecho = parcial.stat().st_size if parcial.exists() else 0
    if hecho > total:
        parcial.unlink()
        hecho = 0
    if hecho == total:
        return
    cabeceras = {"User-Agent": "descargador-local/1.0"}
    if hecho:
        cabeceras["Range"] = f"bytes={hecho}-"
    with urllib.request.urlopen(urllib.request.Request(url, headers=cabeceras), timeout=60) as r:
        if hecho and r.status != 206:  # el servidor no reanuda: empezar de cero
            hecho = 0
        ultimo = time.monotonic()
        with parcial.open("ab" if hecho else "wb") as f:
            while trozo := r.read(BLOQUE):
                f.write(trozo)
                hecho += len(trozo)
                if time.monotonic() - ultimo > 15:
                    print(f"    {nombre}: {hecho / total:6.1%}  {hecho / 1e9:.2f} de {total / 1e9:.2f} GB", flush=True)
                    ultimo = time.monotonic()
            f.flush()
            os.fsync(f.fileno())


def descargar(entrada: dict, raiz: Path = RAIZ, intentos: int = 8, espera: float = 5) -> str:
    destino = destino_seguro(raiz, entrada["destino"])
    marca = destino.with_name(destino.name + ".sha256")
    total, esperado = entrada["bytes"], entrada["sha256"]
    if destino.exists() and destino.stat().st_size == total:
        if (marca.exists() and marca.read_text().strip() == esperado) or sha256(destino) == esperado:
            marca.write_text(esperado)
            return "ya estaba"
    destino.parent.mkdir(parents=True, exist_ok=True)
    parcial = destino.with_name(destino.name + ".parcial")
    for intento in range(1, intentos + 1):
        try:
            _bajar_tramo(entrada["url"], parcial, total, entrada["nombre"])
        except urllib.error.HTTPError as e:
            if e.code in (401, 403, 404):
                raise ErrorDescarga(f"El servidor rechazó {entrada['nombre']} (HTTP {e.code}).") from e
            print(f"    Error HTTP {e.code}, intento {intento} de {intentos}", flush=True)
        except OSError as e:
            print(f"    Conexión interrumpida ({e}), intento {intento} de {intentos}", flush=True)
        if parcial.exists() and parcial.stat().st_size == total:
            break
        time.sleep(min(60, espera * intento))
    else:
        raise ErrorDescarga(f"No se pudo completar {entrada['nombre']}. Vuelve a ejecutar para reanudar.")
    if sha256(parcial) != esperado:
        parcial.unlink()
        raise ErrorDescarga(f"El SHA-256 de {entrada['nombre']} no coincide. Se borró; vuelve a intentarlo.")
    os.replace(parcial, destino)
    marca.write_text(esperado)
    return "descargado y verificado"


def main() -> int:
    ruta = Path(sys.argv[1]) if len(sys.argv) > 1 else RAIZ / "manifiestos" / "fase1.json"
    archivos = json.loads(ruta.read_text(encoding="utf-8"))["archivos"]
    if (RAIZ / "python" / "python.exe").is_file():  # la aplicación instalada ya trae FFmpeg
        archivos = [a for a in archivos if a["destino"] != "motor/descargas/ffmpeg.zip"]
    faltan = sum(a["bytes"] for a in archivos if not (RAIZ / a["destino"]).exists())
    if shutil.disk_usage(RAIZ).free < faltan * 1.5:
        print("No hay espacio suficiente en el disco.")
        return 1
    for a in archivos:
        if not a["url"].startswith(HOSTS_PERMITIDOS):
            print(f"ERROR: origen no permitido: {a['url']}")
            return 1
        print(f"{a['nombre']} ({a['bytes'] / 1e9:.2f} GB, {a['licencia']})", flush=True)

    def tarea(a: dict) -> bool:
        try:
            print(f"    {a['nombre']}: {descargar(a)}", flush=True)
            return True
        except ErrorDescarga as e:
            print(f"ERROR: {e}", flush=True)
            return False

    with ThreadPoolExecutor(max_workers=3) as grupo:
        if not all(list(grupo.map(tarea, archivos))):
            return 1
    print("Todo descargado y verificado.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
