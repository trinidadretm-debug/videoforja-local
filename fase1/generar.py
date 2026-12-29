"""Genera un clip suelto, sin cola, para diagnosticar el motor. Cierra antes el servicio.

  motor/python-servicio/Scripts/python.exe fase1/generar.py --ve "..." --oye "..."
"""
from __future__ import annotations

import argparse
import asyncio
import json
import random
import re
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from servicio.equipo import Monitor, atar_procesos_hijos, detectar  # noqa: E402
from servicio.errores import ErrorUsuario, FaltaVRAM  # noqa: E402
from servicio.medios.archivos import guardar, importar_imagen  # noqa: E402
from servicio.medios.verificar import comprobar_clip  # noqa: E402
from servicio.motores.base import Peticion  # noqa: E402
from servicio.motores.kandinsky6 import Kandinsky6  # noqa: E402
from servicio.motores.ltx23 import Ltx23  # noqa: E402
from servicio.rutas import Datos  # noqa: E402


async def generar(a: argparse.Namespace) -> int:
    datos = Datos()
    motor = (Ltx23 if a.motor == "ltx23" else Kandinsky6)(datos.registros)
    monitor = Monitor(detectar(), lambda _: None)
    if faltas := motor.check_requirements(monitor.equipo):
        raise ErrorUsuario(**faltas[0])
    pedido = Peticion(a.ve, a.oye, a.ancho, a.alto, a.fotogramas, a.semilla,
                      importar_imagen(a.imagen, datos.entradas) if a.imagen else None, a.dice)
    medir = asyncio.create_task(monitor.bucle())
    try:
        for nivel in range(3):
            p, cambio = motor.ajustar(pedido, nivel)
            if cambio:
                print(cambio, flush=True)
            monitor.empezar_pico()
            try:
                g = await motor.generate(p, nivel, lambda e, paso=None, de=None: print(
                    f"  {e}" + (f": paso {paso} de {de}" if de else ""), flush=True))
                break
            except FaltaVRAM:
                continue
        else:
            raise ErrorUsuario("No hay VRAM suficiente.", "Cierra otros programas que usen la GPU.")
        pico = monitor.cerrar_pico()
    finally:
        medir.cancel()
        await motor.unload()
    informe = comprobar_clip(g.archivo, p.ancho, p.alto, p.fotogramas)
    final = datos.clips / f"{time.strftime('%Y%m%d-%H%M%S')}-{a.nombre}.mp4"
    if informe["correcto"]:
        guardar(g.archivo, final)
    print(json.dumps(dict(semilla=p.semilla, tiempos_s=g.tiempos, pico=pico, verificacion=informe),
                     ensure_ascii=False, indent=2))
    print("CLIP CORRECTO" if informe["correcto"] else "CLIP NO VÁLIDO", final if informe["correcto"] else g.archivo)
    return 0 if informe["correcto"] else 1


def main() -> int:
    p = argparse.ArgumentParser(description="Genera y mide un clip con sonido.")
    p.add_argument("--motor", choices=("ltx23", "kandinsky6"), default="ltx23")
    p.add_argument("--ve", required=True, help="Qué se ve")
    p.add_argument("--oye", default="", help="Qué se oye")
    p.add_argument("--dice", default="", help="Palabras exactas que se dicen, en su idioma")
    p.add_argument("--imagen", help="Imagen inicial (ruta completa)")
    p.add_argument("--ancho", type=int, default=512)
    p.add_argument("--alto", type=int, default=512)
    p.add_argument("--fotogramas", type=int, default=121)
    p.add_argument("--semilla", type=int, default=random.randrange(2**32))
    p.add_argument("--nombre", default="clip")
    a = p.parse_args()
    m, f = (32, 8) if a.motor == "ltx23" else (16, 4)
    if a.ancho % m or a.alto % m or (a.fotogramas - 1) % f:
        p.error(f"El ancho y el alto deben ser múltiplos de {m}, y los fotogramas de la forma {f}n+1.")
    if not re.fullmatch(r"[\w-]{1,60}", a.nombre):
        p.error("El nombre solo admite letras, números, guiones y guion bajo.")
    atar_procesos_hijos()
    try:
        return asyncio.run(generar(a))
    except ErrorUsuario as e:
        print(f"ERROR: {e.causa} {e.que_hacer}\n{e.detalle}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
