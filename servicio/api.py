"""API HTTP y WebSocket. Solo atiende a este equipo y a quien tenga la clave de la sesión."""
from __future__ import annotations

import asyncio
import json
import logging
import math
import random
import secrets
from contextlib import asynccontextmanager
from typing import Callable, Literal

from fastapi import APIRouter, Depends, FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator
from starlette.middleware.cors import CORSMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import carpeta
from .bd import BaseDatos
from .cola import recuperacion
from .cola.almacen import Almacen
from .cola.trabajador import Trabajador
from .editor.almacen import Proyectos
from .editor.documento import Documento
from .editor.ligeras import Ligeras
from .equipo import Monitor, detectar
from .errores import ErrorUsuario
from .medios.archivos import COPIA, importar_imagen, limpiar_entradas, miniatura
from .medios.verificar import comprobar_clip
from .motores.aprovechar import aprovechar, validar_carpeta
from .motores.base import VideoEngine
from .motores.instalador import por_descargar
from .rutas import RAIZ, Datos
from .union.almacen import MIMES, Uniones
from .union.exportador import Exportador
from .union.plan import MAX_ELEMENTOS, planear
from .voz.estudio import Estudio
from .voz.subtitulos import MAX_LETRAS, MAX_SUBTITULOS, escribir_srt, leer_srt

log = logging.getLogger("videoforja.api")


class Modelo(BaseModel):
    model_config = ConfigDict(extra="forbid")


class TrabajoNuevo(Modelo):
    motor: str
    ve: str = Field(min_length=1, max_length=4000)
    oye: str = Field(default="", max_length=4000)
    dice: str = Field(default="", max_length=2000)  # palabras exactas, en su idioma
    formato: Literal["16:9", "9:16", "1:1"] = "16:9"
    calidad: Literal["rapida", "alta"] = "rapida"
    duracion: float = Field(default=5, gt=0, le=300)
    semilla: int | None = Field(default=None, ge=0, lt=2**32)
    imagen: str | None = Field(default=None, max_length=1000)  # ruta de un archivo de este equipo
    imagen_id: str | None = Field(default=None, pattern=f"^{COPIA.pattern}$")  # o una ya importada

    @field_validator("ve")
    @classmethod
    def con_texto(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("vacío")
        return v.strip()


class Imagen(Modelo):
    ruta: str = Field(min_length=1, max_length=1000)


class Medir(Modelo):
    formato: Literal["16:9", "9:16", "1:1"]
    calidad: Literal["rapida", "alta"]


class MediosNuevos(Modelo):
    rutas: list[str] = Field(default=[], max_length=MAX_ELEMENTOS)
    clips: list[int] = Field(default=[], max_length=MAX_ELEMENTOS)
    con_sonidos: bool = False  # el editor también admite archivos de solo sonido


class Pieza(Modelo):
    medio: int
    transicion: Literal["corte", "cruzado", "negro", "deslizar"] = "corte"
    segundos: float = Field(default=0.5, ge=0.1, le=3)


class Union(Modelo):
    elementos: list[Pieza] = Field(max_length=MAX_ELEMENTOS)
    formato: Literal["h264", "h265", "webm"] = "h264"
    resolucion: Literal["original", "480", "720", "1080"] = "original"
    quitar_repetidos: bool = False


class Exportar(Modelo):
    union: Union
    destino: str | None = Field(default=None, min_length=1, max_length=1000)
    reemplazar: bool = False


class ProyectoNuevo(Modelo):
    nombre: str = Field(min_length=1, max_length=100)
    doc: Documento


class ProyectoCambio(Modelo):
    nombre: str | None = Field(default=None, min_length=1, max_length=100)
    doc: Documento | None = None


class Preparar(Modelo):
    medios: list[int] = Field(max_length=1000)


class Titulo(Modelo):
    png: str = Field(max_length=30 * 2**20)


class ExportarProyecto(Modelo):
    doc: Documento
    titulos: dict[int, str] = {}
    formato: Literal["h264", "h265", "webm"] = "h264"
    resolucion: Literal["original", "480", "720", "1080"] = "original"
    destino: str | None = Field(default=None, min_length=1, max_length=1000)
    reemplazar: bool = False


class Decir(Modelo):
    texto: str = Field(min_length=1, max_length=5000)
    voz: str
    velocidad: float = Field(default=1, ge=0.5, le=2)


class Transcribir(Modelo):
    doc: Documento
    pistas: list[int] = Field(min_length=1, max_length=40)
    idioma: Literal["auto", "es", "en", "fr", "pt", "it", "de"] = "auto"


class Subtitulo(Modelo):
    desde: float = Field(ge=0, le=100000)
    hasta: float = Field(ge=0, le=100000)
    texto: str = Field(max_length=MAX_LETRAS)


class GuardarSrt(Modelo):
    ruta: str = Field(min_length=1, max_length=1000)
    subtitulos: list[Subtitulo] = Field(min_length=1, max_length=MAX_SUBTITULOS)


class Regenerar(Modelo):
    semilla: int | None = Field(default=None, ge=0, lt=2**32)
    siguientes: bool = False


class Recuperar(Modelo):
    accion: Literal["continuar", "descartar"]
    trabajos: list[int] | None = None


class Instalar(Modelo):
    acepta_licencias: Literal[True]


class Aprovechar(Instalar):
    carpeta: str = Field(min_length=1, max_length=1000)


class Carpeta(Modelo):
    ruta: str | None = Field(min_length=1, max_length=1000)  # None: la de siempre


class Difusor:
    """Reparte los eventos. Un cliente que no los lee se desconecta y vuelve a pedir el estado."""

    def __init__(self):
        self.colas: set[asyncio.Queue] = set()

    def publicar(self, evento: dict) -> None:
        for q in list(self.colas):
            try:
                q.put_nowait(evento)
            except asyncio.QueueFull:
                self.colas.discard(q)
                q.get_nowait()
                q.put_nowait(None)


def crear_app(datos: Datos, motores: list[VideoEngine], token: str, apagar: Callable[[], None] = lambda: None,
              equipo: dict | None = None, reposo: float = 300, origenes: list[str] | None = None) -> FastAPI:
    difusor = Difusor()

    class S:  # estado del servicio, se completa al arrancar
        almacen: Almacen
        trabajador: Trabajador
        uniones: Uniones
        exportador: Exportador
        proyectos: Proyectos
        ligeras: Ligeras
        estudio: Estudio
        monitor: Monitor
        recuperado: dict
        aviso: str | None
        instalacion: dict | None = None
        tarea_instalar: asyncio.Task | None = None

    s = S()
    por_id = {m.id: m for m in motores}

    motor_abierto = lambda: any(m.abierto() for m in motores)

    def publicar_medicion(m: dict) -> None:
        difusor.publicar({**m, "motor_abierto": motor_abierto()})

    @asynccontextmanager
    async def vida(_: FastAPI):
        s.monitor = Monitor(equipo or await asyncio.to_thread(detectar), publicar_medicion)
        log.info("Equipo: %s", s.monitor.equipo)
        for f in datos.temporal.iterdir():  # carpeta propia: solo restos de un cierre brusco
            if f.is_file():
                f.unlink()
        bd = BaseDatos(datos.bd)
        s.aviso = bd.aviso
        if bd.aviso:  # la numeración pudo retroceder: estas copias ya no son de los mismos archivos y se rehacen solas
            for f in datos.ligeras.iterdir():
                f.unlink()
        s.almacen = Almacen(bd, datos.clips)
        if not bd.aviso:  # con una base recuperada no se sabe qué imágenes siguen en uso
            limpiar_entradas(datos.entradas, s.almacen.imagenes_en_uso())
        s.recuperado = await asyncio.to_thread(recuperacion.recuperar, s.almacen, comprobar_clip)
        s.trabajador = Trabajador(s.almacen, por_id, s.monitor, datos, difusor.publicar, reposo)
        s.uniones = Uniones(bd, datos)
        await asyncio.to_thread(s.uniones.recuperar)
        s.proyectos, s.ligeras = Proyectos(bd, datos), Ligeras(s.uniones, datos, difusor.publicar)
        s.exportador = Exportador(s.uniones, s.proyectos, s.trabajador, datos, difusor.publicar, avisar_cola)
        s.estudio = Estudio(s.uniones, datos, difusor.publicar)
        s.trabajador.al_terminar = s.exportador.unir_trabajo
        tareas = [asyncio.create_task(x.bucle()) for x in (s.monitor, s.trabajador, s.exportador, s.ligeras)]
        try:
            yield
        finally:
            if s.tarea_instalar:
                tareas.append(s.tarea_instalar)
            for t in tareas:
                t.cancel()
            await asyncio.gather(*tareas, return_exceptions=True)
            await s.estudio.cerrar()
            for m in motores:
                await m.unload()
            bd.cerrar()

    app = FastAPI(title="VideoForja Local", lifespan=vida, docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])
    app.add_middleware(CORSMiddleware, allow_origins=["http://tauri.localhost", *(origenes or [])],
                       allow_methods=["GET", "POST"], allow_headers=["Authorization", "Content-Type"], max_age=600)
    app.state.servicio = s

    def autorizar(request: Request) -> None:
        dado = request.headers.get("authorization", "")
        if not secrets.compare_digest(dado.encode(), f"Bearer {token}".encode()):
            raise ErrorUsuario("Esta conexión no está autorizada.", "Abre VideoForja desde su acceso directo.", codigo=401)

    @app.exception_handler(ErrorUsuario)
    async def error_usuario(_: Request, e: ErrorUsuario):
        if e.detalle:
            log.error("%s %s", e.causa, e.detalle)
        return JSONResponse(e.publico(), e.codigo)

    @app.exception_handler(RequestValidationError)
    async def error_datos(_: Request, e: RequestValidationError):
        campos = ", ".join(sorted({".".join(str(x) for x in d["loc"][1:]) or "contenido" for d in e.errors()}))
        return JSONResponse(dict(causa=f"Hay datos que no son válidos: {campos}.",
                                 que_hacer="Corrige esos campos y vuelve a intentarlo."), 422)

    @app.exception_handler(Exception)
    async def error_interno(_: Request, e: Exception):
        return JSONResponse(dict(causa="Hubo un fallo inesperado en el servicio.",
                                 que_hacer=f"Vuelve a intentarlo. El detalle está en {datos.registros / 'servicio.log'}."), 500)

    r = APIRouter(prefix="/api", dependencies=[Depends(autorizar)])

    def motor_de(id_: str) -> VideoEngine:
        if id_ not in por_id:
            raise ErrorUsuario("Ese modelo no existe.", "Elige uno de la lista de modelos.", codigo=404)
        return por_id[id_]

    def cola() -> dict:
        a, t = s.almacen, s.trabajador
        motivo = ("instalando" if t.instalando else "exportando" if t.exportando else "recuperacion" if a.ajuste(recuperacion.PENDIENTE)
                  else "manual" if a.ajuste("pausada") else None)
        return dict(pausada=t.pausada, motivo=motivo, activo=t.activo)

    def estado() -> dict:
        return dict(tipo="estado", equipo=s.monitor.equipo, medicion={**s.monitor.muestra, "motor_abierto": motor_abierto()}, cola=cola(),
                    progreso=s.trabajador.progreso, trabajos=s.almacen.trabajos(), recuperacion=ver_recuperacion(),
                    exportaciones=s.uniones.exportaciones(), avance=s.exportador.avance, instalacion=s.instalacion, aviso=s.aviso, transcripcion=s.estudio.actual,
                    carpeta=carpeta.ver(s.almacen.bd, datos))

    def ver_recuperacion() -> dict:
        return dict(pendiente=s.almacen.ajuste(recuperacion.PENDIENTE), **s.recuperado)

    def avisar_cola() -> None:
        s.trabajador.despertar()
        difusor.publicar(dict(tipo="cola", **cola()))

    @r.get("/estado")
    async def _estado():
        return estado()

    @r.post("/carpeta")
    async def _carpeta(p: Carpeta):
        await asyncio.to_thread(carpeta.elegir, s.almacen.bd, datos, p.ruta)
        difusor.publicar(vista := carpeta.ver(s.almacen.bd, datos))
        return vista

    @r.get("/motores")
    async def _motores():
        return [dict(id=m.id, nombre=m.nombre, con_sonido=m.con_sonido, con_imagen_inicial=m.con_imagen_inicial, habla_espanol=m.habla_espanol, fps=m.fps,
                     segundos_por_clip=round(m.fotogramas_por_clip / m.fps, 3), licencias=m.licencias(), limites=m.limites(),
                     por_descargar=por_descargar(m.archivos(), m.raiz),
                     tamanos=[dict(formato=f, calidad=c, ancho=w, alto=h) for (f, c), (w, h) in m.tamanos.items()],
                     faltas=m.check_requirements(s.monitor.equipo)) for m in motores]

    @r.post("/motores/{id_}/instalar", status_code=202)
    async def _instalar(id_: str, _: Instalar):
        return empezar(id_, "instalar", s.estudio.instalar if id_ == "voz" else motor_de(id_).install)

    @r.post("/motores/{id_}/aprovechar", status_code=202)
    async def _aprovechar(id_: str, p: Aprovechar):
        """Usa los archivos que la persona ya tiene en una carpeta. Si están todos, instala también los programas."""
        archivos, raiz = (s.estudio.manifiesto["archivos"], RAIZ) if id_ == "voz" else (motor_de(id_).archivos(), motor_de(id_).raiz)
        origen = await asyncio.to_thread(validar_carpeta, p.carpeta)
        instalar = s.estudio.instalar if id_ == "voz" else motor_de(id_).install

        async def hacer(avisar) -> dict:
            resumen = await aprovechar(archivos, origen, raiz, avisar)
            if not resumen["faltan"]:
                avisar("Instalando los programas", que="instalar")
                await instalar(avisar)
            return resumen

        return empezar(id_, "buscar", hacer)

    def empezar(id_: str, que: Literal["instalar", "buscar"], hacer: Callable) -> dict:
        textos = dict(instalar=("Instalación", "No se instaló"), buscar=("Búsqueda", "No se terminó de buscar"))
        fase = que
        if s.trabajador.activo or s.trabajador.ocupado:
            raise ErrorUsuario("Hay un trabajo o una instalación en marcha.", "Espera a que termine.", codigo=409)
        s.trabajador.instalando = True

        def avisar(etapa: str, paso=None, de=None, estado="en_marcha", error=None, resumen=None, que=None) -> None:
            nonlocal fase
            fase = que or fase
            s.instalacion = dict(tipo="instalacion", motor=id_, que=fase, resumen=resumen, etapa=etapa, paso=paso, de=de, estado=estado, error=error)
            difusor.publicar(s.instalacion)

        async def tarea() -> None:
            try:
                resumen = await hacer(avisar)
                avisar(f"{textos[fase][0]} completa", estado="terminada", resumen=resumen)
            except asyncio.CancelledError:
                avisar(f"{textos[fase][0]} detenida", estado="cancelada")
            except ErrorUsuario as e:
                log.error("%s: %s %s", textos[fase][0], e.causa, e.detalle)
                avisar(textos[fase][1], estado="error", error=e.publico())
            except Exception:
                log.exception(textos[fase][0])
                avisar(textos[fase][1], estado="error", error=dict(
                    causa="Hubo un fallo inesperado.", que_hacer="Vuelve a intentarlo; continúa donde se quedó."))
            finally:
                s.trabajador.instalando = False
                avisar_cola()

        avisar("Empezando")
        avisar_cola()
        s.tarea_instalar = asyncio.create_task(tarea())
        return s.instalacion

    @r.post("/motores/{id_}/instalar/cancelar")
    async def _cancelar_instalacion(id_: str):
        if not s.trabajador.instalando or s.instalacion["motor"] != id_:
            raise ErrorUsuario("No hay ninguna instalación en marcha.", "Actualiza la pantalla.", codigo=409)
        s.tarea_instalar.cancel()
        await asyncio.wait([s.tarea_instalar])
        return s.instalacion

    @r.post("/motores/liberar")
    async def _liberar():
        await s.trabajador.liberar()
        publicar_medicion(dict(tipo="medicion", **s.monitor.muestra))
        return dict(motor_abierto=motor_abierto())

    @r.get("/motores/{id_}/mediciones")
    async def _mediciones(id_: str):
        m = motor_de(id_)
        return [dict(formato=f, calidad=c, ancho=w, alto=h, con_imagen=imagen, medido=s.almacen.estimar(
                    m.id, s.monitor.equipo["gpu"], w, h, m.fotogramas_por_clip, imagen))
                for (f, c), (w, h) in m.tamanos.items() for imagen in ((False, True) if m.con_imagen_inicial else (False,))]

    @r.post("/motores/{id_}/medir", status_code=201)
    async def _medir(id_: str, p: Medir):
        """Un clip de verdad con descripción y semilla fijas; su tiempo y memoria quedan guardados."""
        m = motor_de(id_)
        return await crear_trabajo(TrabajoNuevo(
            motor=m.id, formato=p.formato, calidad=p.calidad, duracion=m.fotogramas_por_clip / m.fps, semilla=42,
            ve="A lighthouse on a rocky coast at sunset, the camera moves slowly over the sea.",
            oye="Waves against the rocks, distant seagulls and soft wind."))

    @r.post("/imagenes", status_code=201)
    async def _importar(p: Imagen):
        return dict(id=(await asyncio.to_thread(importar_imagen, p.ruta, datos.entradas)).name)

    @r.get("/imagenes/{id_}")
    async def _imagen(id_: str):
        return FileResponse(imagen_de(id_))

    def imagen_de(id_: str):
        if not COPIA.fullmatch(id_) or not (datos.entradas / id_).is_file():
            raise ErrorUsuario("Esa imagen ya no está disponible.", "Vuelve a elegirla.", codigo=404)
        return datos.entradas / id_

    def clips_para(m: VideoEngine, duracion: float) -> int:
        return max(1, math.ceil(round(duracion * m.fps) / m.fotogramas_por_clip))

    @r.get("/estimacion")
    async def _estimacion(motor: str, formato: str, calidad: str, duracion: float = 5, con_imagen: bool = False):
        m = motor_de(motor)
        if (formato, calidad) not in m.tamanos or not 0 < duracion <= 300:
            raise ErrorUsuario("Esa combinación no está disponible.", "Elige otro formato, calidad o duración.")
        n, (w, h) = clips_para(m, duracion), m.tamanos[formato, calidad]
        mide = lambda imagen: s.almacen.estimar(m.id, s.monitor.equipo["gpu"], w, h, m.fotogramas_por_clip, imagen)
        primero, resto = mide(con_imagen), mide(m.con_imagen_inicial) if n > 1 else None
        if not primero or (n > 1 and not resto):
            return dict(medido=False, texto="Sin medir", clips=n, ancho=w, alto=h)
        total = primero["segundos_por_clip"] + (n - 1) * (resto["segundos_por_clip"] if resto else 0)
        return dict(medido=True, segundos=round(total), clips=n, ancho=w, alto=h, **{
            k: max((x[k] for x in (primero, resto) if x and x[k] is not None), default=None) for k in ("vram_mib", "ram_mib")},
            muestras=min(x["muestras"] for x in (primero, resto) if x))

    @r.get("/trabajos")
    async def _trabajos():
        return s.almacen.trabajos()

    @r.get("/trabajos/{id_}")
    async def _trabajo(id_: int):
        return s.almacen.trabajo(id_)

    @r.post("/trabajos", status_code=201)
    async def _crear(p: TrabajoNuevo):
        return await crear_trabajo(p)

    async def crear_trabajo(p: TrabajoNuevo) -> dict:
        m = motor_de(p.motor)
        if (p.formato, p.calidad) not in m.tamanos:
            raise ErrorUsuario("Este modelo no admite ese formato y calidad.", "Elige otra combinación.")
        if (p.imagen or p.imagen_id) and not m.con_imagen_inicial:
            raise ErrorUsuario("Este modelo no admite una imagen inicial.", "Quita la imagen o elige otro modelo.")
        if faltas := m.check_requirements(s.monitor.equipo):
            raise ErrorUsuario(faltas[0]["causa"], faltas[0]["que_hacer"], codigo=409)
        imagen = None
        if p.imagen_id:
            imagen = imagen_de(p.imagen_id).name
        elif p.imagen:
            imagen = (await asyncio.to_thread(importar_imagen, p.imagen, datos.entradas)).name
        n, (w, h) = clips_para(m, p.duracion), m.tamanos[p.formato, p.calidad]
        semilla = random.randrange(2**32) if p.semilla is None else p.semilla
        t = s.almacen.crear(semillas=[(semilla + i) % 2**32 for i in range(n)], motor=m.id,
                            modo="imagen" if imagen else "texto", ve=p.ve, oye=p.oye.strip(), dice=p.dice.strip(), imagen=imagen,
                            formato=p.formato, calidad=p.calidad, ancho=w, alto=h, duracion=p.duracion,
                            fotogramas=m.fotogramas_por_clip)
        s.trabajador.cambio(t["id"])
        s.trabajador.despertar()
        return t

    def libre(id_: int) -> None:
        if s.trabajador.activo == id_:
            raise ErrorUsuario("El trabajo todavía se está deteniendo.", "Espera unos segundos.", codigo=409)

    @r.post("/trabajos/{id_}/cancelar")
    async def _cancelar(id_: int):
        t = await s.trabajador.cancelar(id_)
        if not s.almacen.en_estado("interrumpido", "en_cola"):
            s.almacen.poner_ajuste(recuperacion.PENDIENTE, False)
        avisar_cola()
        return t

    @r.post("/trabajos/{id_}/reintentar")
    async def _reintentar(id_: int):
        libre(id_)
        t = s.almacen.reintentar(id_)
        s.trabajador.cambio(id_)
        s.trabajador.despertar()
        return t

    @r.post("/trabajos/{id_}/quitar")
    async def _quitar(id_: int):
        t = s.almacen.ocultar(id_, True)
        s.trabajador.cambio(id_)
        return t

    @r.post("/trabajos/{id_}/restaurar")
    async def _restaurar(id_: int):
        t = s.almacen.ocultar(id_, False)
        s.trabajador.cambio(id_)
        return t

    @r.post("/clips/{id_}/regenerar")
    async def _regenerar(id_: int, p: Regenerar):
        clip = s.almacen.clip(id_)
        libre(clip["trabajo"])
        t = s.almacen.regenerar(clip, random.randrange(2**32) if p.semilla is None else p.semilla, p.siguientes)
        s.trabajador.cambio(t["id"])
        s.trabajador.despertar()
        return t

    @r.get("/clips/{id_}/archivo")
    async def _archivo(id_: int):
        return FileResponse(video_de(id_), media_type="video/mp4")

    def video_de(id_: int):
        ruta = s.almacen.archivo(s.almacen.clip(id_))
        if ruta and not ruta.parent.is_dir():
            raise ErrorUsuario(f"No se encuentra la carpeta de este clip: {ruta.parent}.", "Conecta su disco y vuelve a intentarlo.", codigo=404)
        if not ruta or not ruta.is_file():
            raise ErrorUsuario("Este clip todavía no tiene video.", "Espera a que termine o vuelve a generarlo.", codigo=404)
        return ruta

    @r.get("/clips/{id_}/miniatura")
    async def _miniatura(id_: int):
        video = video_de(id_)
        destino = datos.temporal / f"mini-{id_}-{video.stem}.jpg"
        return FileResponse(await asyncio.to_thread(miniatura, video, destino), media_type="image/jpeg")

    @r.post("/medios", status_code=201)
    async def _anadir(p: MediosNuevos):
        """Añade los que se puedan leer e informa de los demás."""
        medios, fallos = [], []
        for x in [*p.rutas, *p.clips]:
            try:
                if isinstance(x, str):
                    medios.append(await asyncio.to_thread(s.uniones.importar, x, p.con_sonidos))
                else:
                    clip = s.almacen.clip(x)
                    medios.append(await asyncio.to_thread(s.uniones.de_clip, clip, s.almacen.trabajo(clip["trabajo"]), video_de(x)))
            except ErrorUsuario as e:
                log.warning("No se añadió un video: %s %s", e.causa, e.detalle)
                fallos.append(e.publico())
        return dict(medios=medios, fallos=fallos)

    @r.get("/medios/{id_}/miniatura")
    async def _miniatura_medio(id_: int):
        video = s.uniones.video(id_)
        return FileResponse(await asyncio.to_thread(miniatura, video, datos.temporal / f"mini-medio-{id_}.jpg"), media_type="image/jpeg")

    @r.post("/medios/preparar")
    async def _preparar(p: Preparar):
        """Datos de los medios de un proyecto; de paso, encarga las copias ligeras que falten."""
        return [s.ligeras.pedir(x) for x in dict.fromkeys(p.medios)]

    @r.get("/medios/{id_}/onda")
    async def _onda(id_: int):
        return FileResponse(s.ligeras.adorno(id_, "onda"), media_type="application/octet-stream")

    @r.get("/medios/{id_}/tira")
    async def _tira(id_: int):
        return FileResponse(s.ligeras.adorno(id_, "jpg"), media_type="image/jpeg")

    @r.get("/proyectos")
    async def _proyectos():
        return s.proyectos.lista()

    @r.post("/proyectos", status_code=201)
    async def _crear_proyecto(p: ProyectoNuevo):
        medios_validos(p.doc)
        return s.proyectos.abrir(s.proyectos.crear(p.nombre, p.doc))

    @r.get("/proyectos/{id_}")
    async def _abrir_proyecto(id_: int):
        return s.proyectos.abrir(id_)

    @r.post("/proyectos/{id_}")
    async def _guardar_proyecto(id_: int, p: ProyectoCambio):
        if p.nombre:
            s.proyectos.nombrar(id_, p.nombre)
        if p.doc:
            medios_validos(p.doc)
            s.proyectos.guardar(id_, p.doc)
        return dict(guardado=True)

    @r.get("/proyectos/{id_}/versiones")
    async def _versiones(id_: int):
        return s.proyectos.versiones(id_)

    @r.post("/proyectos/{id_}/quitar")
    async def _quitar_proyecto(id_: int):
        s.proyectos.ocultar(id_, True)
        return dict(quitado=True)

    @r.post("/proyectos/{id_}/restaurar")
    async def _restaurar_proyecto(id_: int):
        s.proyectos.ocultar(id_, False)
        return dict(quitado=False)

    # --- voz y subtítulos ---
    @r.get("/voz")
    async def _voz():
        return s.estudio.ficha()

    @r.post("/voz", status_code=201)
    async def _hablar(p: Decir):
        return await s.estudio.hablar(p.texto, p.voz, p.velocidad)

    @r.post("/subtitulos", status_code=202)
    async def _transcribir(p: Transcribir):
        medios_validos(p.doc)
        return s.estudio.transcribir(p.doc, p.pistas, p.idioma)

    @r.post("/subtitulos/cancelar")
    async def _cancelar_subtitulos():
        await s.estudio.cancelar()
        return s.estudio.actual

    @r.post("/subtitulos/leer")
    async def _leer_srt(p: Imagen):
        return dict(subtitulos=await asyncio.to_thread(leer_srt, p.ruta))

    @r.post("/subtitulos/guardar")
    async def _guardar_srt(p: GuardarSrt):
        return dict(ruta=await asyncio.to_thread(escribir_srt, p.ruta, [x.model_dump() for x in p.subtitulos]))

    @r.get("/subtitulos/{id_}")
    async def _subtitulos(id_: str):
        return s.estudio.resultado(id_)

    @r.post("/titulos", status_code=201)
    async def _titulo(p: Titulo):
        return dict(id=await asyncio.to_thread(s.proyectos.guardar_titulo, p.png))

    @r.post("/proyectos/{id_}/exportar", status_code=201)
    async def _exportar_proyecto(id_: int, p: ExportarProyecto):
        nombre = s.proyectos.abrir(id_)["nombre"]
        medios_validos(p.doc)
        return s.exportador.pedir_proyecto(p.model_dump(include={"doc", "titulos", "formato", "resolucion"}), p.destino, p.reemplazar, nombre)

    def medios_validos(doc: Documento) -> None:
        for x in doc.medios() | set(doc.biblioteca):
            s.uniones.sonda(x)

    def ver_union(u: dict) -> dict:
        """La lista con sus videos y lo que se hará al exportarla."""
        medios = {e["medio"]: s.uniones.medio(e["medio"]) for e in u["elementos"]}
        plan = fallo = None
        if u["elementos"]:
            try:
                piezas = s.uniones.elementos(u["elementos"])
                x = planear(piezas, u["formato"], u["resolucion"], u["quitar_repetidos"])
                plan = dict(sin_recodificar=x.copia, motivos=x.motivos, ancho=x.ancho, alto=x.alto, fps=round(float(x.fps), 3),
                            duracion=x.duracion, encadenados=sum(e.repite for e in piezas[1:]), cruces=[float(c / x.fps) for c in x.cruces])
            except ErrorUsuario as e:
                fallo = e.publico()
        return dict(union=u, medios=list(medios.values()), plan=plan, fallo=fallo)

    @r.get("/union")
    async def _union():
        return ver_union(s.uniones.lista())

    @r.post("/union")
    async def _guardar_union(p: Union):
        s.uniones.guardar_lista(p.model_dump())
        return ver_union(p.model_dump())

    @r.post("/exportaciones", status_code=201)
    async def _exportar(p: Exportar):
        return s.exportador.pedir(p.union.model_dump(), p.destino, p.reemplazar)

    @r.post("/exportaciones/{id_}/cancelar")
    async def _cancelar_exportacion(id_: int):
        return s.exportador.cancelar(id_)

    @r.post("/exportaciones/{id_}/reintentar")
    async def _reintentar_exportacion(id_: int):
        return s.exportador.reintentar(id_)

    @r.post("/exportaciones/{id_}/quitar")
    async def _quitar_exportacion(id_: int):
        e = s.uniones.ocultar(id_)
        s.exportador.cambio(id_)
        return e

    @r.post("/cola/pausar")
    async def _pausar():
        s.almacen.poner_ajuste("pausada", True)
        avisar_cola()
        return cola()

    @r.post("/cola/reanudar")
    async def _reanudar():
        s.almacen.poner_ajuste("pausada", False)
        avisar_cola()
        return cola()

    @r.get("/recuperacion")
    async def _recuperacion():
        return ver_recuperacion()

    @r.post("/recuperacion")
    async def _recuperar(p: Recuperar):
        if not s.almacen.ajuste(recuperacion.PENDIENTE):
            raise ErrorUsuario("No hay trabajos por recuperar.", "Actualiza la lista.", codigo=409)
        ids = [t["id"] for t in s.almacen.en_estado("interrumpido", "en_cola")]
        if p.accion == "continuar":
            recuperacion.continuar(s.almacen)
        else:
            recuperacion.descartar(s.almacen, ids if p.trabajos is None else [i for i in p.trabajos if i in ids])
        for i in ids:
            s.trabajador.cambio(i)
        avisar_cola()
        return cola()

    @r.post("/apagar", status_code=202)
    async def _apagar():
        apagar()
        return dict(apagando=True)

    app.include_router(r)

    @app.get("/ver/{clave}")
    async def _ver(clave: str):
        ruta = s.uniones.claves.get(clave)
        if not ruta or not ruta.is_file():
            raise ErrorUsuario("Ese video ya no está disponible.", "Vuelve a añadirlo.", codigo=404)
        return FileResponse(ruta, media_type=MIMES.get(ruta.suffix.lower(), "application/octet-stream"))

    @app.websocket("/ws")
    async def _ws(ws: WebSocket):
        """El primer mensaje debe ser {"token": "..."}; así la clave no aparece en la dirección."""
        await ws.accept()
        try:
            clave = json.loads(await asyncio.wait_for(ws.receive_text(), 5)).get("token", "")
            valida = isinstance(clave, str) and secrets.compare_digest(clave.encode(), token.encode())
        except (asyncio.TimeoutError, ValueError, AttributeError, KeyError):
            valida = False
        except WebSocketDisconnect:
            return
        if not valida:
            await ws.close(4401)
            return
        q: asyncio.Queue = asyncio.Queue(500)

        async def enviar() -> None:
            await ws.send_json(estado())
            while (ev := await q.get()) is not None:
                await ws.send_json(ev)
            await ws.close(4408)

        async def recibir() -> None:
            while (await ws.receive())["type"] != "websocket.disconnect":
                pass

        difusor.colas.add(q)
        tareas = [asyncio.create_task(enviar()), asyncio.create_task(recibir())]
        try:
            await asyncio.wait(tareas, return_when=asyncio.FIRST_COMPLETED)
        finally:
            difusor.colas.discard(q)
            for t in tareas:
                t.cancel()
            await asyncio.gather(*tareas, return_exceptions=True)

    return app
