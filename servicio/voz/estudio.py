"""Voces y subtítulos automáticos. Los dos programas corren aparte, en motor/python-voz, sin red y con el procesador.

Piper tiene licencia GPL-3.0: se usa como programa independiente, con su línea de órdenes, y su código no se mezcla con el del servicio."""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import re
import shutil
import subprocess
import time
from pathlib import Path
from typing import Callable

from ..editor.documento import Documento
from ..editor.render import Fuente, Montaje, audibles, mezclar
from ..errores import Cancelado, ErrorUsuario
from ..medios.archivos import sincronizar
from ..medios.verificar import BIN
from ..motores import instalador
from ..motores.base import Avisar
from ..rutas import MOTOR, RAIZ, Datos
from ..union.almacen import Uniones
from ..union.ffmpeg import COMUN, Proceso
from .subtitulos import cortar

log = logging.getLogger("videoforja.voz")
MANIFIESTO = RAIZ / "manifiestos" / "voz.json"
ENTORNO = MOTOR / "python-voz"
PYTHON = ENTORNO / "Scripts" / "python.exe"
WHISPER = RAIZ / "modelos" / "whisper" / "large-v3-turbo"
VOCES = [
    dict(id="sharvard-m", nombre="Sharvard, mujer, España", archivo="es_ES-sharvard-medium", hablante=1, citar="Corpus Sharvard (Aubanel, García Lecumberri y Cooke, 2014), CC BY 3.0"),
    dict(id="sharvard-h", nombre="Sharvard, hombre, España", archivo="es_ES-sharvard-medium", hablante=0, citar="Corpus Sharvard (Aubanel, García Lecumberri y Cooke, 2014), CC BY 3.0"),
    dict(id="davefx", nombre="Davefx, hombre, España", archivo="es_ES-davefx-medium", hablante=0, citar=None),
    dict(id="ald", nombre="Ald, hombre, México", archivo="es_MX-ald-medium", hablante=0, citar=None),
]
IDIOMAS = ("auto", "es", "en", "fr", "pt", "it", "de")
VERSION = 1  # cambia si cambia la forma de transcribir: lo guardado de antes deja de valer
HILOS = max(2, (os.cpu_count() or 4) // 2)


def _programa(*args: str) -> list[str]:
    return [str(PYTHON), "-P", "-X", "utf8", *args]


async def _correr(args: list[str], proceso: Proceso, linea: Callable[[str], None] = lambda x: None) -> None:
    """Ejecuta un programa de voz. Se puede cancelar con proceso.cancelar()."""
    if proceso.cancelado:
        raise Cancelado
    entorno = {k: v for k, v in os.environ.items() if not k.upper().startswith("PYTHON")} | {"HF_HUB_OFFLINE": "1", "HF_HUB_DISABLE_TELEMETRY": "1"}
    p = proceso.p = await asyncio.create_subprocess_exec(
        *args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=entorno, limit=2**22,
        creationflags=subprocess.CREATE_NO_WINDOW | subprocess.BELOW_NORMAL_PRIORITY_CLASS)
    quejas: list[bytes] = []

    async def leer() -> None:
        async for x in p.stderr:
            quejas.append(x)
            del quejas[:-40]

    lector = asyncio.create_task(leer())
    try:
        async for x in p.stdout:
            linea(x.decode("utf-8", "replace"))
        codigo = await p.wait()
        await lector
    finally:
        lector.cancel()
        if p.returncode is None:
            p.kill()
            await p.wait()
    if proceso.cancelado:
        raise Cancelado
    if codigo:
        texto = b"".join(quejas).decode("utf-8", "replace")
        if re.search(r"MemoryError|bad allocation|failed to allocate", texto):
            raise ErrorUsuario("Faltó memoria RAM.", "Cierra otros programas, o espera a que termine el video que se está generando, y prueba otra vez.", texto)
        raise ErrorUsuario("El programa de voz falló.", "Vuelve a intentarlo. Si se repite, instálalo de nuevo en Modelos.", texto)


class Estudio:
    def __init__(self, uniones: Uniones, datos: Datos, publicar: Callable[[dict], None]):
        self.u, self.datos, self.publicar = uniones, datos, publicar
        self.manifiesto = instalador.leer_manifiesto(MANIFIESTO)
        self.actual: dict | None = None  # la transcripción en marcha o la última
        self.tarea: asyncio.Task | None = None
        self.vuelta = 0  # distingue dos peticiones iguales seguidas
        self.proceso = Proceso()
        self.hablando = asyncio.Lock()
        for f in datos.voces.glob("*.parcial"):
            f.unlink(missing_ok=True)

    # --- instalación ---
    def faltas(self) -> list[dict]:
        if f := instalador.falta_visual_c():
            return f
        con_modelos = instalador.modelos_completos(self.manifiesto)
        if con_modelos and PYTHON.is_file() and (ENTORNO / ".requisitos").is_file():
            return []
        if con_modelos:
            return [dict(causa="Los modelos de voz ya están. Faltan los programas que los usan.", que_hacer="Pulsa Instalar en Modelos: no se vuelven a descargar los modelos.", instalar=True)]
        return [dict(causa="Los subtítulos automáticos y las voces no están instalados.", que_hacer="Instálalos en Modelos; la descarga continúa donde se quedó.", instalar=True)]

    def _exigir(self) -> None:
        if f := self.faltas():
            raise ErrorUsuario(f[0]["causa"], f[0]["que_hacer"], codigo=409)

    def ficha(self) -> dict:
        return dict(id="voz", nombre="Subtítulos y voces", licencias=instalador.licencias(self.manifiesto) + [
                        dict(nombre="Piper 1.9.2 (programa aparte)", licencia="GPL-3.0", bytes=34802488, origen="pypi.org/project/piper-tts"),
                        dict(nombre="faster-whisper 1.2.1 y sus bibliotecas", licencia="MIT, BSD y Apache 2.0", bytes=95 * 10**6, origen="pypi.org/project/faster-whisper")],
                    limites=["La voz Sharvard usa la licencia CC BY 3.0: si publicas un video con ella, cita el corpus Sharvard.",
                             "Las voces son sintéticas: el video exportado queda marcado como generado con IA."],
                    voces=[{k: v[k] for k in ("id", "nombre", "citar")} for v in VOCES], idiomas=list(IDIOMAS), faltas=self.faltas(),
                    por_descargar=instalador.por_descargar(self.manifiesto["archivos"]))

    async def instalar(self, avisar: Avisar) -> None:
        await instalador.instalar(MANIFIESTO, ["voz"], avisar)

    # --- voz desde texto ---
    async def hablar(self, texto: str, voz: str, velocidad: float) -> dict:
        self._exigir()
        v = next((x for x in VOCES if x["id"] == voz), None)
        if not v:
            raise ErrorUsuario("Esa voz no existe.", "Elige una de la lista.")
        # Una línea por párrafo. Los corchetes dobles son órdenes de Piper, no texto.
        lineas = [t for l in texto.replace("[[", "(").replace("]]", ")").splitlines() if (t := " ".join(l.split()))]
        if not any(c.isalnum() for l in lineas for c in l):
            raise ErrorUsuario("No hay nada que decir.", "Escribe un texto con palabras.")
        huella = hashlib.sha256(json.dumps([lineas, v["id"], velocidad]).encode()).hexdigest()[:10]
        corto = re.sub(r"[^\w ]", "", " ".join(lineas))[:40].strip()
        destino = self.datos.voces / f"Voz, {corto} ({huella}).wav"
        async with self.hablando:
            if not destino.is_file():
                escrito, parcial = self.datos.temporal / f"voz-{huella}.txt", self.datos.voces / f"{huella}.wav.parcial"
                try:
                    escrito.write_text("\n".join(lineas), encoding="utf-8")
                    await _correr(_programa("-m", "piper_tts", "-m", str(RAIZ / "modelos" / "voces" / f"{v['archivo']}.onnx"), "-s", str(v["hablante"]),
                                            "--length-scale", f"{1 / velocidad:.4f}", "--sentence-silence", "0.3", "--input-file", str(escrito),
                                            "-f", str(parcial)), Proceso())
                    if not parcial.is_file() or parcial.stat().st_size < 1000:
                        raise ErrorUsuario("No se pudo crear la voz.", "Cambia el texto y vuelve a intentarlo.")
                    await asyncio.to_thread(sincronizar, parcial)
                    os.replace(parcial, destino)
                except OSError as e:
                    raise ErrorUsuario("No se pudo guardar la voz.", "Comprueba que hay espacio en el disco.", str(e))
                finally:
                    escrito.unlink(missing_ok=True)
                    parcial.unlink(missing_ok=True)
        return await asyncio.to_thread(self.u.de_voz, destino)

    # --- subtítulos automáticos ---
    def _poner(self, **x) -> None:
        self.actual = {**(self.actual or {}), **x}
        self.publicar(dict(tipo="transcripcion", **self.actual))

    def _guardado(self, id_: str) -> Path:
        return self.datos.subtitulos / f"{id_}.json"

    def resultado(self, id_: str) -> dict:
        if not re.fullmatch(r"[0-9a-f]{64}", id_) or not self._guardado(id_).is_file():
            raise ErrorUsuario("Esos subtítulos no están listos.", "Vuelve a crearlos.", codigo=404)
        return json.loads(self._guardado(id_).read_text(encoding="utf-8"))

    def transcribir(self, doc: Documento, pistas: list[int], idioma: str) -> dict:
        """Escucha las pistas pedidas tal como suenan en la línea de tiempo: los tiempos ya salen en su sitio."""
        self._exigir()
        if self.tarea and not self.tarea.done():
            raise ErrorUsuario("Ya se están creando unos subtítulos.", "Espera a que terminen o cancélalos.", codigo=409)
        solo = doc.model_copy(update=dict(clips=[c for c in doc.clips if c.medio and c.pista in pistas]))
        m = Montaje(solo, {x: Fuente(str(self.u.video(x)), self.u.sonda(x)) for x in solo.medios()}, {}, doc.ancho, doc.alto)
        oidos = audibles(m)
        if not oidos:
            raise ErrorUsuario("No hay sonido que escuchar.", "Elige una pista con clips que suenen y no estén silenciados.")
        letras = 42 if doc.alto > doc.ancho else 84
        clave = [VERSION, doc.fps, idioma, letras, [[c.medio, c.inicio, c.dura, c.desde, c.velocidad, c.pista, c.transicion, c.entra, c.sale, v] for c, v in oidos]]
        id_ = hashlib.sha256(json.dumps(clave).encode()).hexdigest()
        self.actual, self.vuelta = None, self.vuelta + 1
        if self._guardado(id_).is_file():  # lo ya escuchado no se repite, tampoco después de un corte
            self._poner(id=id_, vuelta=self.vuelta, estado="terminada", etapa="", parte=1, error=None)
            return self.actual
        self.proceso = Proceso()
        self._poner(id=id_, vuelta=self.vuelta, estado="en_marcha", etapa="Preparando el sonido", parte=0, error=None)
        self.tarea = asyncio.create_task(self._transcribir(id_, m, idioma, letras, self.proceso))
        return self.actual

    async def cancelar(self) -> None:
        if not self.tarea or self.tarea.done():
            raise ErrorUsuario("No se están creando subtítulos.", "Actualiza la pantalla.", codigo=409)
        self.proceso.cancelar()
        await asyncio.wait([self.tarea])

    async def cerrar(self) -> None:
        if self.tarea and not self.tarea.done():
            self.tarea.cancel()
            await asyncio.wait([self.tarea])

    async def _transcribir(self, id_: str, m: Montaje, idioma: str, letras: int, proceso: Proceso) -> None:
        nombre, total = f"voz-{id_[:12]}", float(m.doc.total / m.fps)
        oido = self.datos.temporal / f"{nombre}.oido"
        ultimo = 0.0

        def avance(etapa: str, parte: float) -> None:
            nonlocal ultimo
            if etapa != self.actual["etapa"] or time.monotonic() - ultimo > 0.5:
                ultimo = time.monotonic()
                self._poner(etapa=etapa, parte=round(min(1, parte), 3))

        try:
            if shutil.disk_usage(self.datos.temporal).free < 2**30 + total * 48000 * 8:
                raise ErrorUsuario("No hay espacio suficiente en el disco de VideoForja.", "Libera espacio y vuelve a intentarlo.")
            mezcla = await mezclar(m, self.datos.temporal, nombre, proceso, lambda x: avance("Preparando el sonido", x * 0.1))
            await proceso.correr([str(BIN / "ffmpeg.exe"), *COMUN, "-f", "f32le", "-ar", "48000", "-ac", "2", "-i", str(mezcla), "-ac", "1", "-ar", "16000",
                                  "-f", "f32le", str(oido)], total, lambda x: None)
            mezcla.unlink()
            avance("Cargando el modelo de voz", 0.1)
            palabras: list = []
            dicho = dict(idioma=None, fin=False)

            def linea(texto: str) -> None:
                x = json.loads(texto)
                dicho.update({k: x[k] for k in ("idioma", "fin") if k in x})
                palabras.extend(x.get("palabras", []))
                avance("Escuchando", 0.1 + 0.9 * x.get("hasta", 0) / total)

            await _correr(_programa(str(Path(__file__).with_name("transcribir.py")), str(oido), str(WHISPER), idioma, str(HILOS)), proceso, linea)
            if not dicho["fin"]:
                raise ErrorUsuario("El programa de voz se detuvo antes de terminar.", "Vuelve a intentarlo.")
            frases = [x for x in cortar(palabras, letras) if x["desde"] < total]
            if not frases:
                raise ErrorUsuario("No se oye a nadie hablar.", "Elige las pistas donde se habla, o escribe los subtítulos a mano.")
            parcial = self._guardado(id_).with_suffix(".parcial")
            parcial.write_text(json.dumps(dict(idioma=dicho["idioma"], subtitulos=frases), ensure_ascii=False), encoding="utf-8")
            sincronizar(parcial)
            os.replace(parcial, self._guardado(id_))
            self._poner(estado="terminada", etapa="", parte=1)
        except (Cancelado, asyncio.CancelledError):
            self._poner(estado="cancelada", etapa="", parte=None)
        except ErrorUsuario as e:
            log.error("Subtítulos: %s %s", e.causa, e.detalle)
            self._poner(estado="error", etapa="", parte=None, error=e.publico())
        except Exception:
            log.exception("Subtítulos")
            self._poner(estado="error", etapa="", parte=None, error=dict(causa="Hubo un fallo inesperado al crear los subtítulos.", que_hacer="Vuelve a intentarlo."))
        finally:
            for f in self.datos.temporal.glob(f"{nombre}*"):
                try:
                    f.unlink(missing_ok=True)
                except OSError:
                    log.warning("No se pudo borrar %s", f)
