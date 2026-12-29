"""Hace los trabajos de uno en uno: un solo uso de la GPU a la vez."""
from __future__ import annotations

import asyncio
import logging
import shutil
import time
import uuid
from pathlib import Path
from typing import Callable

from .. import carpeta
from ..equipo import Monitor
from ..errores import Cancelado, ErrorUsuario, FaltaVRAM
from ..medios.archivos import apartar, guardar, ultimo_fotograma
from ..medios.verificar import comprobar_clip
from ..habla import repartir
from ..motores.base import Peticion, VideoEngine
from ..rutas import Datos
from .almacen import Almacen
from .recuperacion import PENDIENTE, resultado_de

log = logging.getLogger("videoforja.trabajador")
ESPACIO_MINIMO = 2 * 2**30


class Trabajador:
    def __init__(self, almacen: Almacen, motores: dict[str, VideoEngine], monitor: Monitor, datos: Datos,
                 publicar: Callable[[dict], None], reposo: float = 300):
        self.almacen, self.motores, self.monitor, self.datos = almacen, motores, monitor, datos
        self.publicar, self.reposo = publicar, reposo
        self.aviso = asyncio.Event()
        self.activo: int | None = None  # id del trabajo en curso
        self.cancelado = False
        self.instalando = self.liberando = self.exportando = False
        self.al_terminar: Callable[[dict], None] | None = None  # recibe los videos de varios clips ya completos
        self.progreso: dict | None = None
        self.poca_vram: dict | None = None  # aviso vigente para el clip en curso

    @property
    def pausada(self) -> bool:
        return self.ocupado or self.almacen.ajuste("pausada") or self.almacen.ajuste(PENDIENTE)

    def despertar(self) -> None:
        self.aviso.set()

    def cambio(self, id_: int) -> None:
        self.publicar(dict(tipo="trabajo", trabajo=self.almacen.trabajo(id_)))

    async def bucle(self) -> None:
        descargado = True
        while True:
            self.aviso.clear()
            t = None if self.pausada else self.almacen.siguiente()
            if t:
                descargado = False
                try:
                    await self._trabajo(t)
                except Exception:  # por ejemplo, disco lleno: la cola sigue viva
                    log.exception("No se pudo guardar el estado del trabajo %s", t["id"])
                    await asyncio.sleep(5)
                continue
            try:
                await asyncio.wait_for(self.aviso.wait(), None if descargado else self.reposo)
            except asyncio.TimeoutError:  # sin trabajo durante un rato: devolver la memoria al equipo
                await self._descargar()
                descargado = True

    async def _descargar(self) -> None:
        for m in self.motores.values():
            await m.unload()

    async def liberar(self) -> None:
        """Cierra los motores a petición. Mientras tanto no empieza ningún trabajo."""
        if self.activo or self.ocupado:
            raise ErrorUsuario("El motor se está usando.", "Espera a que termine o cancela el trabajo.", codigo=409)
        self.liberando = True
        try:
            await self._descargar()
        finally:
            self.liberando = False
            self.despertar()

    @property
    def ocupado(self) -> bool:
        return self.instalando or self.liberando or self.exportando

    async def cancelar(self, id_: int) -> dict:
        t = self.almacen.trabajo(id_)
        if t["estado"] not in ("en_cola", "generando", "interrumpido"):
            raise ErrorUsuario("Este trabajo ya había terminado.", "No hace falta cancelarlo.", codigo=409)
        self.almacen.cancelar(id_)
        self.cambio(id_)
        if self.activo == id_:
            self.cancelado = True
            await self.motores[t["motor"]].cancel()
        return self.almacen.trabajo(id_)

    async def _trabajo(self, t: dict) -> None:
        id_, clip = t["id"], None
        self.activo, self.cancelado = id_, False
        self.almacen.poner_estado(id_, "generando")
        self.cambio(id_)
        try:
            motor = self.motores.get(t["motor"])
            if not motor:
                raise ErrorUsuario("El modelo de este trabajo ya no está disponible.", "Crea el trabajo con otro modelo.")
            for otro in self.motores.values():  # dos modelos abiertos no caben en la VRAM
                if otro is not motor and otro.abierto():
                    await otro.unload()
            for clip in [c for c in t["clips"] if c["estado"] == "pendiente"]:
                if self.pausada:
                    self.almacen.poner_estado(id_, "en_cola")
                    return
                await self._clip(motor, self.almacen.trabajo(id_), clip)
                if self.cancelado:
                    return
            self.almacen.poner_estado(id_, "terminado")
            if len(t["clips"]) > 1 and self.al_terminar:
                try:
                    self.al_terminar(self.almacen.trabajo(id_))
                except Exception:  # los clips ya están guardados: el trabajo no falla por esto
                    log.exception("No se pudo unir el trabajo %s", id_)
        except Cancelado:
            if not self.cancelado:  # el motor paró sin que nadie lo pidiera
                self.almacen.fallar(id_, clip and clip["id"], dict(
                    causa="La generación se detuvo de forma inesperada.", que_hacer="Pulsa Reintentar."))
        except ErrorUsuario as e:
            log.error("Trabajo %s: %s %s", id_, e.causa, e.detalle)
            if not self.cancelado:
                self.almacen.fallar(id_, clip and clip["id"], e.publico())
        except Exception:
            log.exception("Fallo inesperado en el trabajo %s", id_)
            if not self.cancelado:
                self.almacen.fallar(id_, clip and clip["id"], dict(
                    causa="Hubo un fallo inesperado.",
                    que_hacer=f"Pulsa Reintentar. El detalle está en {self.datos.registros / 'servicio.log'}."))
        finally:
            self.activo = self.progreso = self.poca_vram = None
            self.cambio(id_)

    def _revisar_vram(self, motor: VideoEngine) -> None:
        """Con otro programa ocupando la GPU no siempre hay un error: la generación puede ir lentísima."""
        if motor.abierto():
            return  # lo ocupado incluye al propio motor: no se puede saber cuánto es de otros
        usada, total = self.monitor.muestra.get("vram_mib"), self.monitor.equipo["vram_total_mib"]
        self.poca_vram = None
        if usada is not None and total and total - usada < motor.vram_libre_mib:
            self.poca_vram = dict(causa=f"Otros programas ya usan {usada / 1024:.1f} GB de VRAM.".replace(".", ",", 1),
                                  que_hacer="El clip puede tardar mucho más. Cierra los programas que usen la GPU, "
                                            "como juegos o asistentes de IA locales.")
            log.warning(self.poca_vram["causa"])

    async def _clip(self, motor: VideoEngine, t: dict, clip: dict) -> None:
        if shutil.disk_usage(self.datos.raiz).free < ESPACIO_MINIMO:
            raise ErrorUsuario("Queda menos de 2 GB libres en el disco.", "Libera espacio y pulsa Reintentar.")
        if elegida := carpeta.elegida(self.almacen.bd):  # antes de generar, no después de esperar varios minutos
            if not elegida.is_dir():
                raise ErrorUsuario(f"No se encuentra la carpeta de los videos: {elegida}.", "Conecta su disco o elige otra carpeta en Crear, y pulsa Reintentar.")
            if shutil.disk_usage(elegida).free < ESPACIO_MINIMO:
                raise ErrorUsuario("Quedan menos de 2 GB libres en el disco de los videos.", "Libera espacio o elige otra carpeta en Crear, y pulsa Reintentar.")
        self.almacen.empezar_clip(clip["id"])
        self.cambio(t["id"])
        temporal: Path | None = None
        self._revisar_vram(motor)
        inicio = time.time()
        con_imagen = motor.con_imagen_inicial if clip["indice"] else bool(t["imagen"])
        medido = None if t["nivel"] else self.almacen.estimar(
            motor.id, self.monitor.equipo["gpu"], t["ancho"], t["alto"], t["fotogramas"], con_imagen)

        def avisar(etapa: str, paso: int | None = None, de: int | None = None) -> None:
            self.progreso = dict(tipo="progreso", trabajo=t["id"], clip=clip["id"], indice=clip["indice"],
                                 clips=len(t["clips"]), etapa=etapa, paso=paso, de=de, aviso=self.poca_vram, inicio=inicio,
                                 estimado=medido and medido["segundos_por_clip"])
            self.publicar(self.progreso)

        try:
            imagen = self.datos.entradas / t["imagen"] if t["imagen"] else None
            if clip["indice"]:
                imagen = None
                if motor.con_imagen_inicial:
                    previo = t["clips"][clip["indice"] - 1]
                    temporal = self.datos.temporal / f"{uuid.uuid4().hex}.png"
                    imagen = await asyncio.to_thread(ultimo_fotograma, self.almacen.archivo(previo),
                                                     previo["resultado"]["fotogramas"], temporal)
            dice = repartir(t["dice"], len(t["clips"]))[clip["indice"]]
            pedido = Peticion(t["ve"], t["oye"], t["ancho"], t["alto"], t["fotogramas"], clip["semilla"], imagen, dice)
            await self._generar(motor, t, clip, pedido, avisar)
        finally:
            if temporal:
                temporal.unlink(missing_ok=True)

    async def _generar(self, motor: VideoEngine, t: dict, clip: dict, pedido: Peticion, avisar) -> None:
        nivel = t["nivel"]  # si un clip anterior necesitó ajustes, se siguen usando
        while True:
            p, _ = motor.ajustar(pedido, nivel)
            self.monitor.empezar_pico()
            inicio = time.monotonic()
            try:
                if self.cancelado:
                    raise Cancelado
                generado = await motor.generate(p, nivel, avisar)
                segundos = time.monotonic() - inicio - generado.tiempos.get("arranque", 0)
                break
            except FaltaVRAM as e:
                log.warning("Trabajo %s, nivel %s: falta VRAM: %s", t["id"], nivel, e)
                if nivel == 2:
                    raise ErrorUsuario("No hay VRAM suficiente, ni con más uso de la RAM ni con menor resolución.",
                                       "Cierra otros programas que usen la GPU, elige una calidad menor y pulsa Reintentar.",
                                       str(e)) from e
                nivel += 1
                self.almacen.poner_nivel(t["id"], nivel, motor.ajustar(pedido, nivel)[1])
                self.cambio(t["id"])
            finally:
                pico = self.monitor.cerrar_pico()
        avisar("Comprobando el clip")
        informe = await asyncio.to_thread(comprobar_clip, generado.archivo, p.ancho, p.alto, p.fotogramas)
        if not informe["correcto"]:
            generado.archivo.unlink(missing_ok=True)
            raise ErrorUsuario("El clip generado no es válido: " + " ".join(informe["problemas"]),
                               "Vuelve a generarlo con otra semilla o cambia la descripción.")
        destino = self.almacen.destino(clip)
        try:
            await asyncio.to_thread(apartar, destino)
            await asyncio.to_thread(guardar, generado.archivo, destino)
        except OSError as e:
            interno = self.almacen.destino_interno(clip)
            if destino == interno:
                raise
            log.warning("No se pudo guardar en %s (%s): el clip se queda en la carpeta de datos", destino, e)
            destino = interno
            await asyncio.to_thread(apartar, destino)
            await asyncio.to_thread(guardar, generado.archivo, destino)
        resultado = resultado_de(self.almacen, destino, clip, informe, segundos=round(segundos, 1), pico=pico,
                                 tiempos=generado.tiempos)
        medicion = dict(motor=motor.id, gpu=self.monitor.equipo["gpu"], ancho=p.ancho, alto=p.alto,
                        fotogramas=p.fotogramas, con_imagen=int(p.imagen is not None), segundos=round(segundos, 1), **pico)
        self.almacen.terminar_clip(clip["id"], resultado, medicion if nivel == 0 else None)
        if self.cancelado:  # terminó justo al cancelar: el clip hecho se conserva
            self.almacen.cancelar(t["id"])
        self.cambio(t["id"])
