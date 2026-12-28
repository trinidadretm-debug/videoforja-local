"""Crea el instalador de Windows. Uso: py -3.12 instalador/preparar.py

Reúne en instalador/carga lo que lleva la aplicación (servicio, su propio Python, FFmpeg, nodo de Kandinsky, manual y
licencias) y llama a Tauri. Necesita que fase1/descargar.py y fase1/instalar.py ya se hayan ejecutado en este proyecto."""
from __future__ import annotations

import compileall
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
CARGA, SALIDA = RAIZ / "instalador" / "carga", RAIZ / "instalador" / "salida"
DESTINO = "x86_64-pc-windows-msvc"  # carpeta propia: no se mezcla con la compilación normal
SIN = shutil.ignore_patterns("__pycache__", "*.pyc")


def python() -> None:
    """El Python 3.12 oficial de este equipo, sin lo que la aplicación no usa, y las bibliotecas del servicio ya verificadas."""
    base, destino = Path(sys.base_prefix), CARGA / "python"
    if sys.version_info[:2] != (3, 12) or not (base / "LICENSE.txt").is_file():
        raise SystemExit("Ejecuta este programa con el Python 3.12 de python.org: py -3.12 instalador/preparar.py")
    destino.mkdir(parents=True)
    for n in ("python.exe", "pythonw.exe", "python3.dll", "python312.dll", "vcruntime140.dll", "vcruntime140_1.dll", "LICENSE.txt"):
        shutil.copy2(base / n, destino / n)
    shutil.copytree(base / "DLLs", destino / "DLLs", ignore=shutil.ignore_patterns("tcl*", "tk*", "_tkinter*", "_test*", "*.ico"))
    fuera = {str(base / "Lib" / n) for n in ("site-packages", "test", "idlelib", "tkinter", "turtledemo", "pydoc_data")}
    shutil.copytree(base / "Lib", destino / "Lib", ignore=lambda c, ns: [n for n in ns if n == "__pycache__" or str(Path(c) / n) in fuera])
    entorno = RAIZ / "motor" / "python-servicio"
    if (entorno / ".requisitos").read_text() != hashlib.sha256((RAIZ / "servicio" / "requisitos.txt").read_bytes()).hexdigest():
        raise SystemExit("Las bibliotecas del servicio no están al día: py -3.12 fase1/instalar.py")
    shutil.copytree(entorno / "Lib" / "site-packages", destino / "Lib" / "site-packages", ignore=lambda c, ns: [n for n in ns if n == "__pycache__" or n.startswith("pip")])


def licencias() -> None:
    """Los textos que piden las licencias de lo que se distribuye."""
    destino = CARGA / "licencias"
    destino.mkdir()
    shutil.copy2(RAIZ / "LICENSE", destino / "VideoForja Local, MIT.txt")
    shutil.copy2(RAIZ / "motor" / "ffmpeg" / "LICENSE.txt", destino / "FFmpeg, GPL-3.0.txt")
    ffmpeg = next(a for a in json.loads((RAIZ / "manifiestos" / "fase1.json").read_text(encoding="utf-8"))["archivos"] if a["destino"].endswith("ffmpeg.zip"))
    commit = re.search(r"-g([0-9a-f]{7,})", ffmpeg["url"])[1]
    (destino / "LEEME.txt").write_text(f"""VideoForja Local incluye estos programas de otros autores:

- FFmpeg, GPL-3.0. Programa aparte, sin cambios. Compilado: {ffmpeg['url']}
  Código fuente: https://github.com/FFmpeg/FFmpeg/tree/{commit}
  Guiones de compilación: https://github.com/FFmpeg-Builds/FFmpeg-Builds
- Python {sys.version.split()[0]}, licencia PSF: python/LICENSE.txt
- Bibliotecas de Python: su licencia está en python/Lib/site-packages, en la carpeta .dist-info de cada una.
- Nodo kandinsky6, MIT: nodos/kandinsky6/LICENSE
- Bibliotecas de Rust y JavaScript, y tipografías: «Bibliotecas de la aplicación.txt»

ComfyUI, Piper y los modelos no van incluidos: se descargan de su origen si los instalas, y la pantalla Modelos muestra sus licencias.
""", encoding="utf-8")
    textos: dict[str, list[str]] = {}
    sin_texto = []

    def anotar(nombre: str, carpeta: Path, licencia: str) -> None:
        hay = [f for f in sorted(carpeta.iterdir()) if f.is_file() and re.match(r"(licen[sc]e|copying|notice|copyright|ofl)", f.name, re.I)]
        for f in hay:
            textos.setdefault(f.read_text(encoding="utf-8", errors="replace").strip(), []).append(f"{nombre} ({licencia})")
        if not hay:
            sin_texto.append(f"{nombre} ({licencia})")

    m = json.loads(subprocess.run(["cargo", "metadata", "--format-version", "1", "--offline", "--filter-platform", DESTINO], cwd=RAIZ / "app" / "src-tauri",
                                  check=True, capture_output=True).stdout)
    for p in m["packages"]:
        if p["source"]:
            anotar(f"{p['name']} {p['version']}", Path(p["manifest_path"]).parent, p["license"] or "ver texto")
    modulos, vistos = RAIZ / "app" / "node_modules", set()
    cola = list(json.loads((RAIZ / "app" / "package.json").read_text(encoding="utf-8"))["dependencies"])
    while cola:
        if (n := cola.pop()) in vistos:
            continue
        vistos.add(n)
        d = json.loads((modulos / n / "package.json").read_text(encoding="utf-8"))
        cola += d.get("dependencies", {})
        anotar(f"{n} {d['version']}", modulos / n, d.get("license", "ver texto"))
    with (destino / "Bibliotecas de la aplicación.txt").open("w", encoding="utf-8") as f:
        f.write("Sin texto propio en su paquete; se aplica la licencia indicada:\n" + "\n".join(sorted(set(sin_texto))) + "\n")
        for texto, de in textos.items():
            f.write("\n" + "=" * 80 + "\n" + "\n".join(sorted(set(de))) + "\n\n" + texto + "\n")


def carga() -> None:
    shutil.rmtree(CARGA, ignore_errors=True)
    CARGA.mkdir(parents=True)
    python()
    for n in ("servicio", "fase1", "manifiestos"):
        shutil.copytree(RAIZ / n, CARGA / n, ignore=SIN)
    shutil.copytree(RAIZ / "manual", CARGA / "manual")
    for n in ("ffmpeg.exe", "ffprobe.exe"):
        (CARGA / "motor" / "ffmpeg" / "bin").mkdir(parents=True, exist_ok=True)
        shutil.copy2(RAIZ / "motor" / "ffmpeg" / "bin" / n, CARGA / "motor" / "ffmpeg" / "bin")
    for nodo in json.loads((RAIZ / "manifiestos" / "fase1.json").read_text(encoding="utf-8"))["nodos"]:
        fuente, destino = RAIZ / "motor" / "base" / "custom_nodes" / nodo["nombre"], CARGA / "nodos" / nodo["nombre"]
        if (fuente / ".commit").read_text() != nodo["commit"]:
            raise SystemExit(f"El nodo {nodo['nombre']} no está al día: py -3.12 fase1/instalar.py")
        shutil.copytree(fuente, destino, ignore=SIN)
        shutil.copy2(RAIZ / "motor" / "fuentes" / nodo["nombre"] / "LICENSE", destino)
    licencias()
    # Compilado de antemano: abre antes y no aparecen archivos nuevos junto al programa.
    for n in ("python", "servicio", "fase1"):
        compileall.compile_dir(CARGA / n, quiet=2, workers=0, stripdir=str(CARGA), invalidation_mode=compileall.py_compile.PycInvalidationMode.UNCHECKED_HASH)


def main() -> int:
    carga()
    print(f"Carga: {sum(f.stat().st_size for f in CARGA.rglob('*') if f.is_file()) / 1e6:.0f} MB", flush=True)
    app = RAIZ / "app"
    # El ejecutable se publica: que no lleve dentro las carpetas de quien lo compila.
    cargo = os.environ.get("CARGO_HOME") or str(Path.home() / ".cargo")
    sin_rutas = [f"--remap-path-prefix={de}={a}" for de, a in ((Path.home(), "casa"), (cargo, "cargo"), (RAIZ, "videoforja"))]
    subprocess.run([shutil.which("node"), str(app / "node_modules" / "@tauri-apps" / "cli" / "tauri.js"), "build", "--target", DESTINO,
                    "--config", "src-tauri/instalador.json"], cwd=app, check=True, env={**os.environ, "CARGO_ENCODED_RUSTFLAGS": "\x1f".join(sin_rutas)})
    version = json.loads((app / "package.json").read_text(encoding="utf-8"))["version"]
    hecho = next((app / "src-tauri" / "target" / DESTINO / "release" / "bundle" / "nsis").glob(f"*{version}*-setup.exe"))
    SALIDA.mkdir(exist_ok=True)
    final = SALIDA / f"VideoForja Local {version} instalador.exe"
    parcial = final.with_suffix(".parcial")
    shutil.copy2(hecho, parcial)
    os.replace(parcial, final)
    huella = hashlib.sha256(final.read_bytes()).hexdigest()
    final.with_suffix(".sha256.txt").write_text(f"{huella}  {final.name}\n", encoding="utf-8")
    print(f"{final}\n{final.stat().st_size / 1e6:.0f} MB, SHA-256 {huella}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
