"""Al abrir: conserva lo terminado, detecta archivos incompletos y deja la cola lista para continuar."""
from __future__ import annotations

import json
import logging
import time
from pathlib import Path
from typing import Callable

from .almacen import Almacen

log = logging.getLogger("videoforja.recuperacion")
PENDIENTE = "recuperacion_pendiente"
FALTA_ARCHIVO = json.dumps(dict(causa="El archivo del clip falta o está incompleto.",
                                que_hacer="Vuelve a generar este clip."), ensure_ascii=False)


def resultado_de(almacen: Almacen, ruta: Path, clip: dict, informe: dict, **extra) -> dict:
    v = informe["video"]
    return dict(archivo=ruta.relative_to(almacen.carpeta).as_posix() if ruta.is_relative_to(almacen.carpeta) else str(ruta), bytes=ruta.stat().st_size,
                semilla=clip["semilla"], ancho=v["ancho"], alto=v["alto"], fotogramas=v["fotogramas"],
                verificacion=informe, **extra)


def _guardado(almacen: Almacen, clip: dict, desde: float) -> Path | None:
    """El video que se guardó justo antes del corte. Uno más viejo con ese nombre es de otra lista de trabajos."""
    for ruta in (almacen.destino(clip), almacen.destino_interno(clip)):
        if ruta.is_file() and ruta.stat().st_mtime >= desde - 2:
            return ruta
    return None


def recuperar(almacen: Almacen, comprobar: Callable[..., dict]) -> dict:
    informe = dict(trabajos=[], clips_conservados=0, clips_por_repetir=0, archivos_incompletos=[])
    for t in almacen.trabajos():
        activo = t["estado"] in ("generando", "interrumpido", "en_cola")
        for clip in t["clips"]:
            if clip["estado"] == "generando":
                # El corte pudo llegar entre guardar el video y anotarlo: si está completo, se aprovecha.
                ruta = _guardado(almacen, clip, time.mktime(time.strptime(t["actualizado"], "%Y-%m-%dT%H:%M:%S")))
                r = comprobar(ruta, fotogramas=t["fotogramas"]) if ruta else None
                if r and r["correcto"]:
                    almacen.terminar_clip(clip["id"], resultado_de(almacen, ruta, clip, r, recuperado=True))
                elif activo:
                    with almacen.bd.cambio() as c:
                        c.execute("UPDATE clips SET estado='pendiente' WHERE id=?", (clip["id"],))
            elif clip["estado"] == "terminado":
                ruta = almacen.archivo(clip)
                if not ruta.is_relative_to(almacen.carpeta) and not ruta.parent.parent.is_dir():
                    log.warning("Su disco o carpeta no está conectado: %s", ruta)  # no se da por perdido
                    continue
                completo = ruta.is_file() and ruta.stat().st_size == clip["resultado"]["bytes"]
                if completo and activo:
                    completo = comprobar(ruta, fotogramas=clip["resultado"]["fotogramas"])["correcto"]
                if completo:
                    continue
                informe["archivos_incompletos"].append(clip["resultado"]["archivo"])
                log.warning("Falta o está incompleto: %s", ruta)
                with almacen.bd.cambio() as c:
                    if activo:
                        c.execute("UPDATE clips SET estado='pendiente', resultado=NULL WHERE id=?", (clip["id"],))
                    else:
                        c.execute("UPDATE clips SET estado='error', resultado=NULL, error=? WHERE id=?",
                                  (FALTA_ARCHIVO, clip["id"]))
                        c.execute("UPDATE trabajos SET estado='error', error=? WHERE id=?", (FALTA_ARCHIVO, t["id"]))
        if t["estado"] == "generando":
            almacen.poner_estado(t["id"], "interrumpido")
        elif t["estado"] == "cancelado":
            almacen.cancelar(t["id"])
    pendientes = almacen.en_estado("interrumpido", "en_cola")
    for t in pendientes:
        hechos = sum(c["estado"] == "terminado" for c in t["clips"])
        informe["trabajos"].append(dict(id=t["id"], estado=t["estado"], ve=t["ve"], clips_terminados=hechos,
                                        clips_totales=len(t["clips"])))
        informe["clips_conservados"] += hechos
        informe["clips_por_repetir"] += len(t["clips"]) - hechos
    almacen.poner_ajuste(PENDIENTE, bool(pendientes))
    return informe


def continuar(almacen: Almacen) -> None:
    with almacen.bd.cambio() as c:
        c.execute("UPDATE trabajos SET estado='en_cola' WHERE estado='interrumpido'")
    almacen.poner_ajuste(PENDIENTE, False)


def descartar(almacen: Almacen, ids: list[int]) -> None:
    """Cancela lo que faltaba de esos trabajos; los clips terminados se conservan."""
    for id_ in ids:
        if almacen.trabajo(id_)["estado"] in ("interrumpido", "en_cola"):
            almacen.cancelar(id_)
    almacen.poner_ajuste(PENDIENTE, bool(almacen.en_estado("interrumpido", "en_cola")))
