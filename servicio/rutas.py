"""Carpetas del proyecto. VIDEOFORJA_DATOS permite usar otra carpeta de datos."""
from __future__ import annotations

import logging
import os
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
MOTOR = RAIZ / "motor"
COMFY = MOTOR / "ComfyUI_windows_portable"
BASE_COMFY = MOTOR / "base"


def reparar_mudanza() -> None:
    """Dos cosas guardan rutas completas y dejan de valer si la carpeta cambia de sitio: se corrigen al abrir."""
    log = logging.getLogger("videoforja")
    try:
        ficha = MOTOR / "python-voz" / "pyvenv.cfg"
        if ficha.is_file():
            datos = dict(l.split(" = ", 1) for l in ficha.read_text(encoding="utf-8").splitlines() if " = " in l)
            propio = "%d.%d" % sys.version_info[:2]
            if not (Path(datos.get("home", "")) / "python.exe").is_file() and datos.get("version", "").startswith(propio + "."):
                datos |= dict(home=sys.base_prefix, executable=str(Path(sys.base_prefix) / "python.exe"))
                ficha.write_text("".join(f"{k} = {v}\n" for k, v in datos.items()), encoding="utf-8")
                log.info("El programa de voz se adaptó a la carpeta nueva")
        enlace, modelos = BASE_COMFY / "models", RAIZ / "modelos"
        if os.path.isjunction(enlace) and not (enlace.exists() and enlace.samefile(modelos)):
            import _winapi
            modelos.mkdir(exist_ok=True)
            os.rmdir(enlace)  # quita solo el enlace, nunca lo que hay detrás
            _winapi.CreateJunction(str(modelos), str(enlace))
            log.info("El enlace a los modelos se adaptó a la carpeta nueva")
    except OSError:
        log.exception("No se pudo adaptar la carpeta nueva")


class Datos:
    def __init__(self, carpeta: Path | None = None):
        self.raiz = Path(carpeta or os.environ.get("VIDEOFORJA_DATOS") or RAIZ / "datos").resolve()
        self.clips = self.raiz / "clips"
        self.entradas = self.raiz / "entradas"
        self.exportados = self.raiz / "exportados"
        self.ligeras = self.raiz / "ligeras"
        self.titulos = self.raiz / "titulos"
        self.voces = self.raiz / "voces"
        self.subtitulos = self.raiz / "subtitulos"
        self.temporal = self.raiz / "temporal"
        self.registros = self.raiz / "registros"
        self.bd = self.raiz / "videoforja.sqlite3"
        self.conexion = self.raiz / "servicio.json"
        self.bloqueo = self.raiz / "servicio.lock"
        for c in (self.clips, self.entradas, self.exportados, self.ligeras, self.titulos, self.voces, self.subtitulos, self.temporal, self.registros):
            c.mkdir(parents=True, exist_ok=True)
