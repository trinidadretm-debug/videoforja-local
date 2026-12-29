"""Instala ComfyUI, FFmpeg y los nodos a partir de lo ya descargado. Se puede repetir sin riesgo."""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
MOTOR = RAIZ / "motor"
BASE = MOTOR / "base"
COMFY = MOTOR / "ComfyUI_windows_portable"
PYTHON = COMFY / "python_embeded" / "python.exe"
TAR = Path(os.environ["SystemRoot"]) / "System32" / "tar.exe"  # lee .zip y .7z


def ejecutar(*args, **kw) -> None:
    print(">", " ".join(str(a) for a in args[:6]), flush=True)
    subprocess.run([str(a) for a in args], check=True, **kw)


def descomprimir(archivo: Path, destino: Path) -> None:
    """El tar de Windows 11 abre .7z; el de Windows 10 puede que no, y entonces se usa 7-Zip si está."""
    if subprocess.run([str(TAR), "-xf", str(archivo), "-C", str(destino)]).returncode == 0:
        return
    for base in ("ProgramFiles", "ProgramFiles(x86)"):
        siete = Path(os.environ.get(base, "")) / "7-Zip" / "7z.exe"
        if siete.is_file():
            print("El programa de Windows no pudo abrirlo; se usa 7-Zip.", flush=True)
            shutil.rmtree(destino)
            destino.mkdir()
            ejecutar(siete, "x", "-y", "-bd", f"-o{destino}", archivo, stdout=subprocess.DEVNULL)
            return
    raise SystemExit(f"ERROR: Windows no pudo abrir {archivo.name}. Instala 7-Zip desde 7-zip.org y repite la instalación.")


def extraer(archivo: Path, destino: Path) -> None:
    """Extrae en una carpeta temporal y la renombra al final: un corte no deja restos válidos."""
    if destino.exists():
        return
    temporal = destino.with_name("_x")  # nombre corto: hay rutas de casi 200 letras dentro
    shutil.rmtree(temporal, ignore_errors=True)
    temporal.mkdir(parents=True)
    descomprimir(archivo, temporal)
    hijos = list(temporal.iterdir())
    if len(hijos) == 1 and hijos[0].is_dir():
        os.replace(hijos[0], destino)
        temporal.rmdir()
    else:
        os.replace(temporal, destino)


def instalar_requisitos(nodo: Path) -> None:
    ejecutar(PYTHON, "-s", "-m", "pip", "install", "--disable-pip-version-check", "--no-warn-script-location", "-r", nodo / "requirements.txt",
             "-c", RAIZ / "manifiestos" / "nodo-versiones.txt")


def instalar_nodo(nodo: dict) -> None:
    destino = BASE / "custom_nodes" / nodo["nombre"]
    marca = destino / ".commit"
    if marca.exists() and marca.read_text() == nodo["commit"]:
        return
    incluido = RAIZ / "nodos" / nodo["nombre"]  # la aplicación instalada ya lo trae: no necesita Git
    if (incluido / ".commit").is_file() and (incluido / ".commit").read_text() == nodo["commit"]:
        shutil.rmtree(destino, ignore_errors=True)
        shutil.copytree(incluido, destino, ignore=shutil.ignore_patterns(".commit"))
        instalar_requisitos(destino)
        marca.write_text(nodo["commit"])
        return
    fuente = MOTOR / "fuentes" / nodo["nombre"]
    if not (fuente / ".git").exists():
        fuente.mkdir(parents=True, exist_ok=True)
        ejecutar("git", "init", "-q", fuente)
        ejecutar("git", "-C", fuente, "remote", "add", "origin", nodo["repo"])
    ejecutar("git", "-C", fuente, "fetch", "-q", "--depth", "1", "origin", nodo["commit"])
    ejecutar("git", "-C", fuente, "checkout", "-q", "--force", nodo["commit"])
    shutil.rmtree(destino, ignore_errors=True)
    shutil.copytree(fuente / nodo["subcarpeta"], destino)
    instalar_requisitos(destino)
    marca.write_text(nodo["commit"])


def instalar_python(nombre: str, requisitos: Path) -> None:
    """Un Python 3.12 propio, con versiones y hashes fijados."""
    destino, huella = MOTOR / nombre, hashlib.sha256(requisitos.read_bytes()).hexdigest()
    marca = destino / ".requisitos"
    if marca.exists() and marca.read_text() == huella:
        return
    if sys.version_info[:2] != (3, 12):
        raise SystemExit("Ejecuta este instalador con Python 3.12: py -3.12 fase1/instalar.py")
    ejecutar(sys.executable, "-m", "venv", destino)  # el del servicio también vale para crear el de voz
    ejecutar(destino / "Scripts" / "python.exe", "-m", "pip", "install", "--disable-pip-version-check",
             "--require-hashes", "--only-binary", ":all:", "-r", requisitos)
    marca.write_text(huella)


def instalar_voz() -> None:
    instalar_python("python-voz", RAIZ / "servicio" / "voz" / "requisitos.txt")


def main() -> int:
    if sys.argv[1:] == ["voz"]:
        instalar_voz()
        print("Instalación completa.")
        return 0
    nombre = next(iter(sys.argv[1:]), "fase1")  # fase1: Kandinsky; ltx23: LTX-2.3
    manifiesto = json.loads((RAIZ / "manifiestos" / f"{nombre}.json").read_text(encoding="utf-8"))
    extraer(MOTOR / "descargas" / "ffmpeg.zip", MOTOR / "ffmpeg")
    extraer(MOTOR / "descargas" / "comfyui.7z", COMFY)
    (BASE / "custom_nodes").mkdir(parents=True, exist_ok=True)
    if not (BASE / "models").exists():
        import _winapi
        _winapi.CreateJunction(str(RAIZ / "modelos"), str(BASE / "models"))
    for nodo in manifiesto["nodos"]:
        instalar_nodo(nodo)
    if not (RAIZ / "python" / "python.exe").is_file():  # la aplicación instalada trae el suyo
        instalar_python("python-servicio", RAIZ / "servicio" / "requisitos.txt")
    ejecutar(PYTHON, "-s", "-c", "import torch;print('torch',torch.__version__,'| CUDA',torch.cuda.is_available(),"
             "'|',torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'sin GPU CUDA')")
    ejecutar(MOTOR / "ffmpeg" / "bin" / "ffprobe.exe", "-version", stdout=subprocess.DEVNULL)
    print("Instalación completa.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
