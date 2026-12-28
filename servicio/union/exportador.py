"""Exporta de una en una. El archivo final aparece solo cuando está completo y comprobado."""
from __future__ import annotations

import asyncio
import logging
import os
import shutil
import time
from pathlib import Path
from typing import Callable

from ..cola.trabajador import Trabajador
from ..errores import Cancelado, ErrorUsuario
from ..medios.archivos import sincronizar
from ..rutas import Datos
from ..editor.almacen import Proyectos
from ..editor.documento import Documento
from ..editor.render import Fuente, Montaje, comprobar_montaje, medida_salida, renderizar
from .almacen import Uniones
from .ffmpeg import NOMBRES, Proceso, codificadores, comprobar, orden
from .plan import FORMATOS, planear

log = logging.getLogger("videoforja.exportador")
MARGEN = 500 * 2**20


class Exportador:
    def __init__(self, uniones: Uniones, proyectos: Proyectos, trabajador: Trabajador, datos: Datos, publicar: Callable[[dict], None],
                 avisar_cola: Callable[[], None]):
        self.avisar_cola = avisar_cola
        self.u, self.proyectos, self.trabajador, self.datos, self.publicar = uniones, proyectos, trabajador, datos, publicar
        self.aviso = asyncio.Event()
        self.activa: int | None = None
        self.proceso: Proceso | None = None
        self.gpu: dict[str, str] | None = None
        self.avance: dict | None = None

    def cambio(self, id_: int) -> None:
        self.publicar(dict(tipo="exportacion", exportacion=self.u.exportacion(id_), avance=self.avance if self.activa == id_ else None))

    def pedir(self, peticion: dict, destino: str | None, reemplazar: bool, nombre: str = "video", trabajo: int | None = None) -> dict:
        elementos = self.u.elementos(peticion["elementos"])
        planear(elementos, peticion["formato"], peticion["resolucion"], peticion["quitar_repetidos"])
        ruta = (self.u.validar_destino(destino, peticion["formato"], [Path(e.ruta) for e in elementos], reemplazar) if destino
                else self.u.destino_libre(nombre, FORMATOS[peticion["formato"]][0]))
        e = self.u.crear(peticion | dict(reemplazar=reemplazar), ruta, trabajo)
        self.cambio(e["id"])
        self.aviso.set()
        return e

    def montaje(self, peticion: dict) -> Montaje:
        """Prepara un proyecto para exportarlo. La petición guarda la línea de tiempo tal como estaba al pedirla."""
        doc = Documento.model_validate(peticion["doc"])
        comprobar_montaje(doc, peticion["titulos"])
        fuentes = {id_: Fuente(str(self.u.video(id_)), self.u.sonda(id_)) for id_ in doc.medios()}
        pistas = {p.id: p.tipo for p in doc.pistas}
        if any(c.medio and not fuentes[c.medio].sonda["video"] and pistas[c.pista] == "video" for c in doc.clips):
            raise ErrorUsuario("Hay un sonido en una pista de video.", "Muévelo a una pista de sonido.")
        titulos = {int(k): self.proyectos.titulo(v) for k, v in peticion["titulos"].items()}
        return Montaje(doc, fuentes, titulos, *medida_salida(doc, peticion["resolucion"]))

    def pedir_proyecto(self, peticion: dict, destino: str | None, reemplazar: bool, nombre: str) -> dict:
        m = self.montaje(peticion)
        ruta = (self.u.validar_destino(destino, peticion["formato"], [Path(f.ruta) for f in m.fuentes.values()], reemplazar) if destino
                else self.u.destino_libre(nombre, FORMATOS[peticion["formato"]][0]))
        e = self.u.crear(peticion | dict(reemplazar=reemplazar), ruta)
        self.cambio(e["id"])
        self.aviso.set()
        return e

    def unir_trabajo(self, t: dict) -> None:
        """Un video largo queda también en un solo archivo cuando termina su último clip."""
        medios = [self.u.de_clip(c, t, self.datos.clips / c["resultado"]["archivo"]) for c in t["clips"]]
        self.pedir(dict(elementos=[dict(medio=m["id"], transicion="corte", segundos=0.5) for m in medios], formato="h264",
                        resolucion="original", quitar_repetidos=False), None, False, f"video-{t['id']:05d}", t["id"])

    def reintentar(self, id_: int) -> dict:
        e = self.u.exportacion(id_)
        if e["estado"] not in ("error", "cancelada", "interrumpida"):
            raise ErrorUsuario("Esta exportación no necesita reintentarse.", "Solo se reintentan las que no se completaron.", codigo=409)
        self.montaje(e["peticion"]) if "doc" in e["peticion"] else self.u.elementos(e["peticion"]["elementos"])
        self.u.cambiar_peticion(id_, reemplazar=False)  # el permiso valía para el archivo de entonces, no para otro posterior
        e = self.u.poner(id_, "en_cola")
        self.cambio(id_)
        self.aviso.set()
        return e

    def cancelar(self, id_: int) -> dict:
        if self.u.exportacion(id_)["estado"] not in ("en_cola", "exportando"):
            raise ErrorUsuario("Esta exportación ya había terminado.", "No hace falta cancelarla.", codigo=409)
        if self.activa == id_:
            self.proceso.cancelar()
        else:
            self.u.poner(id_, "cancelada")
            self.cambio(id_)
        return self.u.exportacion(id_)

    async def bucle(self) -> None:
        while True:
            self.aviso.clear()
            if e := self.u.siguiente():
                try:
                    await self._exportar(e)
                except Exception:
                    log.exception("No se pudo guardar el estado de la exportación %s", e["id"])
                    await asyncio.sleep(5)
                continue
            await self.aviso.wait()

    async def _exportar(self, e: dict) -> None:
        id_, parcial = e["id"], self.u.parcial(e)
        self.activa, self.proceso, self.avance = id_, Proceso(), None
        self.u.poner(id_, "exportando")
        self.cambio(id_)
        try:
            resultado = await self._crear(e, parcial)
            destino = Path(e["destino"])
            if destino.exists() and not e["peticion"].get("reemplazar"):  # apareció mientras se exportaba
                destino = self.u.sin_pisar(destino)
                resultado["notas"].append(f"Ya había un archivo con ese nombre: este se guardó como «{destino.name}».")
                nuevo = self.u.parcial(e | dict(destino=str(destino)))
                os.replace(parcial, nuevo)
                parcial = nuevo
            self.u.poner(id_, "guardando", resultado, destino=destino)  # si se va la luz aquí, al abrir se termina de guardar
            await asyncio.to_thread(os.replace, parcial, destino)
            self.u.poner(id_, "terminada", resultado)
        except Cancelado:
            self.u.poner(id_, "cancelada")
        except ErrorUsuario as x:
            log.error("Exportación %s: %s %s", id_, x.causa, x.detalle)
            self.u.poner(id_, "error", error=x.publico())
        except PermissionError as x:
            log.error("Exportación %s: %s", id_, x)
            self.u.poner(id_, "error", error=dict(causa="Windows no permitió guardar el video en esa carpeta.",
                                                  que_hacer="Cierra el archivo si está abierto en otro programa, o elige otra carpeta."))
        except Exception:
            log.exception("Exportación %s", id_)
            self.u.poner(id_, "error", error=dict(causa="Hubo un fallo inesperado al exportar.", que_hacer=(
                f"Pulsa Reintentar. El detalle está en {self.datos.registros / 'servicio.log'}.")))
        finally:
            self.activa = self.avance = self.proceso = None
            for f in (parcial, *self.datos.temporal.glob(f"union-{id_}.*"), *self.datos.temporal.glob(f"union-{id_}-*")):
                try:
                    f.unlink(missing_ok=True)
                except OSError:
                    log.warning("No se pudo borrar %s", f)
            self.cambio(id_)

    async def _crear(self, e: dict, parcial: Path) -> dict:
        pet, inicio, notas = e["peticion"], time.monotonic(), []
        if "doc" in pet:
            m = await asyncio.to_thread(self.montaje, pet)
            p, elementos = m.plan, []
        else:
            m, elementos = None, self.u.elementos(pet["elementos"])
            p = planear(elementos, pet["formato"], pet["resolucion"], pet["quitar_repetidos"])
        hace_falta = MARGEN + (sum(Path(x.ruta).stat().st_size for x in elementos) if p.copia else 0)
        if not parcial.parent.is_dir():
            raise ErrorUsuario("La carpeta de destino ya no existe.", "Vuelve a exportar y elige otra carpeta.")
        if shutil.disk_usage(parcial.parent).free < hace_falta:
            raise ErrorUsuario("No hay espacio suficiente en el disco de destino.", "Libera espacio o elige otro disco, y pulsa Reintentar.")
        if m and shutil.disk_usage(self.datos.temporal).free < MARGEN + p.duracion * 4 * 2**20:
            raise ErrorUsuario("No hay espacio suficiente en el disco de VideoForja.", "Libera espacio y pulsa Reintentar.")
        gpu = None
        if not p.copia and pet["formato"] != "webm":
            if self.gpu is None:
                self.gpu = await asyncio.to_thread(codificadores)
            gpu = self.gpu.get(pet["formato"])
            if gpu and self.trabajador.activo:
                gpu = None
                notas.append("Se usó el procesador porque la GPU estaba generando un video.")

        def avisar(etapa: str, parte: float | None = None) -> None:
            self.avance = dict(id=e["id"], etapa=etapa, parte=parte)
            self.publicar(dict(tipo="avance", **self.avance))

        async def codificar(con: str | None) -> None:
            texto = "Uniendo sin recodificar la imagen" if p.copia else f"Exportando con la GPU {NOMBRES[con]}" if con else "Exportando con el procesador"
            avisar(texto, 0)
            if m:
                await renderizar(m, pet["formato"], con, self.datos.temporal, e["id"], parcial, self.proceso, lambda x: avisar(texto, x))
                return
            args = await asyncio.to_thread(orden, elementos, p, pet["formato"], con, self.datos.temporal, e["id"], parcial)
            await self.proceso.correr(args, p.duracion, lambda x: avisar(texto, x))

        if gpu:
            self.trabajador.exportando = True  # un solo uso de la GPU a la vez
            self.avisar_cola()
            try:
                await codificar(gpu)
            except ErrorUsuario as x:
                log.warning("Falló la GPU al exportar; se repite con el procesador: %s", x.detalle)
                notas.append("La GPU no pudo exportar este video y se usó el procesador.")
                gpu = None
            finally:
                self.trabajador.exportando = False
                self.avisar_cola()
            if gpu is None:
                await codificar(None)
        else:
            await codificar(None)
        avisar("Comprobando el video")
        informe = await asyncio.to_thread(comprobar, parcial, p, pet["formato"])
        if p.copia and not informe["correcto"]:  # dos videos iguales en apariencia pueden no pegarse bien
            log.warning("La copia directa no es válida (%s); se recodifica", informe["problemas"])
            notas.append("Los videos no se pudieron pegar tal cual y se recodificaron.")
            p.copia = False
            await codificar(None)
            avisar("Comprobando el video")
            informe = await asyncio.to_thread(comprobar, parcial, p, pet["formato"])
        if self.proceso.cancelado:
            raise Cancelado
        if not informe.pop("correcto"):
            raise ErrorUsuario("El video exportado no pasó la comprobación y no se guardó.", "Pulsa Reintentar. Si se repite, prueba otro formato.",
                               " ".join(informe["problemas"]))
        await asyncio.to_thread(sincronizar, parcial)
        informe.pop("problemas")
        return dict(informe, bytes=parcial.stat().st_size, sin_recodificar=p.copia, codificador=NOMBRES[gpu] if gpu else None if p.copia else "CPU",
                    segundos=round(time.monotonic() - inicio, 1), notas=notas)
