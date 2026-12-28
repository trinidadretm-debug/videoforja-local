"""Instala, actualiza y desinstala de verdad en una carpeta de prueba. Uso: python pruebas/real_instalador.py <instalador.exe> [carpeta vacía o nueva]

Cierra antes VideoForja. Usa el registro y el menú Inicio de esta cuenta, y los deja como estaban si no había otra instalación."""
import os, shutil, subprocess, sys, time
from pathlib import Path

EXE = Path(sys.argv[1]).resolve()
BASE = Path(sys.argv[2] if len(sys.argv) > 2 else Path(__file__).resolve().parents[1].parent / "Prueba ñ VideoForja")
if BASE.exists():
    raise SystemExit(f"{BASE} ya existe: elige otra carpeta.")
DESTINO, mal, abiertas = BASE / "Video Forja", 0, []
SIN_PATH = {k: v for k, v in os.environ.items() if k.upper() != "PATH"} | {"PATH": r"C:\Windows\System32;C:\Windows"}


def exige(ok, texto, extra=""):
    global mal
    mal += not ok
    print("BIEN" if ok else "MAL ", texto, "" if ok else extra, flush=True)


def instalar(destino=DESTINO):
    # /D va al final y sin comillas, aunque tenga espacios: así lo pide NSIS.
    return subprocess.run(f'"{EXE}" /S /D={destino}', timeout=300, env=SIN_PATH).returncode


def esperar(f, segundos=60):
    fin = time.monotonic() + segundos
    while time.monotonic() < fin:
        if f():
            return True
        time.sleep(0.25)
    return False


def abrir():
    antes = DESTINO / "datos" / "servicio.json"
    antes.unlink(missing_ok=True)
    p = subprocess.Popen([str(DESTINO / "videoforja.exe")], env=SIN_PATH)
    abiertas.append(p)
    return p, esperar(lambda: antes.is_file() and (DESTINO / "datos" / "videoforja.sqlite3").is_file())


def desinstalar():
    subprocess.run([str(DESTINO / "uninstall.exe"), "/S"], timeout=60, env=SIN_PATH)
    return esperar(lambda: not (DESTINO / "uninstall.exe").exists() and not (DESTINO / ".videoforja").exists(), 120)


try:
    BASE.mkdir()
    larga = BASE / ("a" * 60)
    exige(instalar(larga) == 7 and not larga.exists(), "rechaza una ruta demasiado larga y no deja restos")
    ajena = BASE / "ajena"
    (ajena / "python").mkdir(parents=True)
    (ajena / "python" / "mio.py").write_text("mío", encoding="utf-8")
    exige(instalar(ajena) == 6 and [x.name for x in ajena.rglob("*")] == ["python", "mio.py"], "no toca una carpeta con archivos de otro programa")

    t = time.monotonic()
    codigo = instalar()
    exige(codigo == 0 and (DESTINO / "videoforja.exe").is_file(), f"instala en {time.monotonic() - t:.0f} s en una carpeta con espacios y ñ", codigo)
    p, ok = abrir()
    exige(ok, "abre sin Python, Git ni FFmpeg en el equipo (PATH mínimo)")
    datos = DESTINO / "datos"
    (datos / "clips" / "mio.mp4").write_bytes(b"video")
    (DESTINO / "modelos").mkdir(exist_ok=True)
    (DESTINO / "modelos" / "m.bin").write_bytes(b"modelo")
    (DESTINO / "servicio" / "viejo.py").write_text("resto de otra versión", encoding="utf-8")
    bd = (datos / "videoforja.sqlite3").stat().st_size

    codigo = instalar()
    exige(codigo == 0 and p.poll() is not None, "actualiza con la aplicación abierta: la cierra antes", codigo)
    exige(not (DESTINO / "servicio" / "viejo.py").exists(), "la actualización no mezcla archivos de dos versiones")
    exige((datos / "clips" / "mio.mp4").read_bytes() == b"video" and (datos / "videoforja.sqlite3").stat().st_size >= bd and (DESTINO / "modelos" / "m.bin").exists(),
          "la actualización conserva videos, proyectos y modelos")
    p, ok = abrir()
    exige(ok, "abre después de actualizar")

    exige(desinstalar() and p.poll() is not None, "desinstala con la aplicación abierta")
    quedan = sorted(x.name for x in DESTINO.iterdir())
    exige(quedan == ["datos", "modelos"], "al desinstalar solo quedan los datos y los modelos", quedan)
    exige((datos / "clips" / "mio.mp4").read_bytes() == b"video", "los videos siguen intactos")
    exige(instalar() == 0 and abrir()[1] and (datos / "clips" / "mio.mp4").exists(), "vuelve a instalar sobre los datos conservados")
    desinstalar()
finally:
    for p in abiertas:
        p.kill()
    esperar(lambda: not (DESTINO / "datos" / "servicio.json").exists(), 15)
    shutil.rmtree(BASE, ignore_errors=True)
print("Todo bien" if not mal else f"{mal} fallos")
sys.exit(bool(mal))
