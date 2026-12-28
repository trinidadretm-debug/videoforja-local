"""Videos importados, lista de unión y exportaciones en SQLite."""
from __future__ import annotations

import json
import logging
import os
import re
import secrets
import time
from pathlib import Path, PureWindowsPath

from .. import carpeta
from ..bd import BaseDatos
from ..errores import ErrorUsuario
from ..medios.archivos import de_red
from ..medios.sondear import EXTENSIONES, SONIDOS, sondear
from ..rutas import Datos
from .plan import FORMATOS, Elemento

log = logging.getLogger("videoforja.uniones")
ahora = lambda: time.strftime("%Y-%m-%dT%H:%M:%S")
JSON = lambda x: json.dumps(x, ensure_ascii=False)
VACIA = dict(elementos=[], formato="h264", resolucion="original", quitar_repetidos=False)
MIMES = {".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/mp4", ".webm": "video/webm", ".mkv": "video/x-matroska", ".avi": "video/x-msvideo", ".wav": "audio/wav"}


class Uniones:
    def __init__(self, bd: BaseDatos, datos: Datos):
        self.bd, self.datos = bd, datos
        self.claves: dict[str, Path] = {}  # direcciones de reproducción, válidas solo mientras el servicio está abierto
        self.de_ruta: dict[Path, str] = {}

    def direccion(self, ruta: Path) -> str:
        """El reproductor no puede enviar la clave de sesión en una cabecera: cada video recibe una dirección al azar."""
        if ruta not in self.de_ruta:
            clave = secrets.token_urlsafe(24)
            self.de_ruta[ruta], self.claves[clave] = clave, ruta
        return f"/ver/{self.de_ruta[ruta]}"

    # --- medios ---
    def importar(self, origen: str, admite_sonido: bool = False) -> dict:
        """Guarda una referencia: el original no se copia ni se cambia."""
        mal = lambda causa: ErrorUsuario(causa, "Elige un video MP4, MOV, MKV, WebM o AVI"
                                         + (", o un sonido MP3, WAV, M4A, AAC, FLAC, OGG u Opus," if admite_sonido else "") + " de este equipo.")
        if de_red(origen) or "\0" in origen:
            raise mal("El archivo debe estar en un disco de este equipo.")
        ruta = Path(origen)
        if not ruta.is_absolute() or ruta.suffix.lower() not in (EXTENSIONES | SONIDOS if admite_sonido else EXTENSIONES) or not ruta.is_file():
            raise mal(f"No se encontró «{ruta.name}» o su formato no se admite.")
        return self._medio(ruta.resolve(), None, admite_sonido)

    def de_clip(self, clip: dict, trabajo: dict, archivo: Path) -> dict:
        return self._medio(archivo, dict(clip=clip["id"], trabajo=trabajo["id"], indice=clip["indice"], ve=trabajo["ve"]))

    def de_voz(self, archivo: Path) -> dict:
        """Una voz creada aquí: vive en la carpeta de datos y cuenta como hecha con IA."""
        return self._medio(archivo, None, True, propio=True)

    def _medio(self, ruta: Path, clip: dict | None, admite_sonido: bool = False, propio: bool = False) -> dict:
        st = ruta.stat()
        guardada = ruta.relative_to(self.datos.raiz).as_posix() if (clip or propio) and ruta.is_relative_to(self.datos.raiz) else str(ruta)
        f = self.bd.con.execute("SELECT id FROM medios WHERE ruta=? AND bytes=? AND fecha=?", (guardada, st.st_size, st.st_mtime_ns)).fetchone()
        if f and (admite_sonido or self.sonda(f["id"])["video"]):
            return self.medio(f["id"])
        sonda = sondear(ruta, admite_sonido)
        sonda["ia"] = sonda["ia"] or bool(clip) or propio
        with self.bd.cambio() as c:
            id_ = c.execute("INSERT INTO medios(ruta,bytes,fecha,clip,sonda) VALUES(?,?,?,?,?)",
                            (guardada, st.st_size, st.st_mtime_ns, JSON(clip) if clip else None, JSON(sonda))).lastrowid
        return self.medio(id_)

    def ruta_de(self, f) -> Path:
        return self.datos.raiz / f["ruta"]  # si la ruta es absoluta, se queda como está

    def _fila(self, id_: int):
        f = self.bd.con.execute("SELECT * FROM medios WHERE id=?", (id_,)).fetchone()
        if not f:
            raise ErrorUsuario("Ese video no está en la lista.", "Vuelve a añadirlo.", codigo=404)
        return f

    def disponible(self, f) -> Path | None:
        ruta = self.ruta_de(f)
        try:
            st = ruta.stat()
        except OSError:
            return None
        return ruta if (st.st_size, st.st_mtime_ns) == (f["bytes"], f["fecha"]) else None

    def medio(self, id_: int) -> dict:
        f = self._fila(id_)
        s, clip, ruta = json.loads(f["sonda"]), json.loads(f["clip"] or "null"), self.disponible(f)
        nombre = f"Clip {clip['indice'] + 1}: {clip['ve']}" if clip else Path(f["ruta"]).name
        v = s["video"] or {}
        return dict(id=f["id"], nombre=nombre, clip=clip, duracion=s["duracion"], tipo="video" if v else "sonido", ancho=v.get("ancho"),
                    alto=v.get("alto"), fps=v.get("fps"), codec=(v or s["audio"])["codec"], con_sonido=bool(s["audio"]), disponible=bool(ruta),
                    url=self.direccion(ruta) if ruta else None)

    def sonda(self, id_: int) -> dict:
        return json.loads(self._fila(id_)["sonda"])

    def video(self, id_: int) -> Path:
        f = self._fila(id_)
        if not (ruta := self.disponible(f)):
            raise ErrorUsuario(f"«{Path(f['ruta']).name}» cambió, se movió o se borró.", "Quítalo de la lista y vuelve a añadirlo.", codigo=409)
        return ruta

    def elementos(self, lista: list[dict]) -> list[Elemento]:
        salida, previo = [], None
        for e in lista:
            f = self._fila(e["medio"])
            clip = json.loads(f["clip"] or "null")
            sigue = bool(clip and previo and clip["trabajo"] == previo["trabajo"] and clip["indice"] == previo["indice"] + 1)
            salida.append(Elemento(str(self.video(f["id"])), json.loads(f["sonda"]), e["transicion"], e["segundos"], sigue))
            previo = clip
        return salida

    # --- lista de unión ---
    def lista(self) -> dict:
        f = self.bd.con.execute("SELECT datos FROM union_actual").fetchone()
        return VACIA | (json.loads(f["datos"]) if f else {})

    def guardar_lista(self, datos: dict) -> None:
        for e in datos["elementos"]:
            if not json.loads(self._fila(e["medio"])["sonda"])["video"]:
                raise ErrorUsuario("Ese archivo solo tiene sonido.", "Úsalo en el editor.")
        with self.bd.cambio() as c:
            c.execute("INSERT INTO union_actual VALUES(1,?) ON CONFLICT(id) DO UPDATE SET datos=excluded.datos", (JSON(datos),))

    # --- exportaciones ---
    def exportacion(self, id_: int) -> dict:
        f = self.bd.con.execute("SELECT * FROM exportaciones WHERE id=?", (id_,)).fetchone()
        if not f:
            raise ErrorUsuario("Esa exportación no existe.", "Actualiza la lista.", codigo=404)
        d = dict(f)
        for k in ("peticion", "resultado", "error"):
            d[k] = json.loads(d[k]) if d[k] else None
        ruta = Path(d["destino"])
        if d["estado"] == "terminada":
            d["disponible"] = ruta.is_file()
            d["url"] = self.direccion(ruta) if d["disponible"] else None
        return {**d, "nombre": ruta.name}

    def exportaciones(self) -> list[dict]:
        return [self.exportacion(f["id"]) for f in self.bd.con.execute("SELECT id FROM exportaciones WHERE oculta=0 ORDER BY id").fetchall()]

    def siguiente(self) -> dict | None:
        f = self.bd.con.execute("SELECT id FROM exportaciones WHERE estado='en_cola' ORDER BY id LIMIT 1").fetchone()
        return self.exportacion(f["id"]) if f else None

    def destino_libre(self, base: str, extension: str) -> Path:
        base = re.sub(r"[^\w-]+", "-", base).strip("-")[:60] or "video"
        usados = {f["destino"].lower() for f in self.bd.con.execute("SELECT destino FROM exportaciones")}
        destino = carpeta.elegida(self.bd) or self.datos.exportados
        n = 1
        while True:
            ruta = destino / f"{base}{'' if n == 1 else f'-{n}'}{extension}"
            if not ruta.exists() and str(ruta).lower() not in usados:
                return ruta
            n += 1

    def validar_destino(self, destino: str, formato: str, fuentes: list[Path], reemplazar: bool) -> Path:
        mal = lambda causa, hacer="Elige otra carpeta u otro nombre.", codigo=400: ErrorUsuario(causa, hacer, codigo=codigo)
        extension = FORMATOS[formato][0]
        if de_red(destino) or "\0" in destino or not Path(destino).is_absolute():
            raise mal("El video debe guardarse en un disco de este equipo.")
        ruta = Path(destino)
        if ruta.suffix.lower() != extension:
            ruta = ruta.with_name(ruta.name + extension)
        if re.search(r'[<>:"|?*\x00-\x1f]', ruta.name) or PureWindowsPath(ruta.name).is_reserved() or not ruta.parent.is_dir():
            raise mal("Esa carpeta no existe o el nombre no es válido.")
        ruta = ruta.parent.resolve() / ruta.name
        if ruta.is_relative_to(self.datos.raiz) and not ruta.is_relative_to(self.datos.exportados):
            raise mal("Esa carpeta es interna de VideoForja.")
        if ruta.exists():
            if any(os.path.samefile(ruta, f) for f in fuentes):
                raise mal("No se puede guardar encima de uno de los videos que se unen.", "Elige otro nombre: los originales no se tocan.")
            if not ruta.is_file() or not reemplazar:
                raise mal("Ya existe un archivo con ese nombre.", codigo=409)
        activas = self.bd.con.execute("SELECT destino FROM exportaciones WHERE estado IN('en_cola','exportando','guardando')")
        if any(f["destino"].lower() == str(ruta).lower() for f in activas):
            raise mal("Ya se está exportando un video con ese nombre.", codigo=409)
        return ruta

    def crear(self, peticion: dict, destino: Path, trabajo: int | None = None) -> dict:
        with self.bd.cambio() as c:
            id_ = c.execute("INSERT INTO exportaciones(creado,estado,trabajo,peticion,destino) VALUES(?,'en_cola',?,?,?)",
                            (ahora(), trabajo, JSON(peticion), str(destino))).lastrowid
        return self.exportacion(id_)

    @staticmethod
    def sin_pisar(ruta: Path) -> Path:
        n = 2
        while (otra := ruta.with_name(f"{ruta.stem}-{n}{ruta.suffix}")).exists():
            n += 1
        return otra

    def cambiar_peticion(self, id_: int, **campos) -> None:
        with self.bd.cambio() as c:
            c.execute("UPDATE exportaciones SET peticion=? WHERE id=?", (JSON(self.exportacion(id_)["peticion"] | campos), id_))

    def poner(self, id_: int, estado: str, resultado: dict | None = None, error: dict | None = None, destino: Path | None = None) -> dict:
        with self.bd.cambio() as c:
            if destino:
                c.execute("UPDATE exportaciones SET destino=? WHERE id=?", (str(destino), id_))
            c.execute("UPDATE exportaciones SET estado=?, resultado=?, error=? WHERE id=?",
                      (estado, JSON(resultado) if resultado else None, JSON(error) if error else None, id_))
        return self.exportacion(id_)

    def ocultar(self, id_: int) -> dict:
        if self.exportacion(id_)["estado"] in ("en_cola", "exportando", "guardando"):
            raise ErrorUsuario("La exportación está en marcha.", "Cancélala antes de quitarla.", codigo=409)
        with self.bd.cambio() as c:
            c.execute("UPDATE exportaciones SET oculta=1 WHERE id=?", (id_,))
        return self.exportacion(id_)

    @staticmethod
    def parcial(e: dict) -> Path:
        """Junto al destino, para que el cambio de nombre final sea instantáneo."""
        d = Path(e["destino"])
        return d.with_name(f"{d.name}.{e['id']}.parcial")

    def recuperar(self) -> None:
        """Tras un corte: termina de guardar lo ya comprobado, borra lo que quedó a medias y deja reintentar."""
        for f in self.bd.con.execute("SELECT id FROM exportaciones WHERE estado IN('en_cola','exportando','guardando')").fetchall():
            e = self.exportacion(f["id"])
            parcial, destino = self.parcial(e), Path(e["destino"])
            try:
                if e["estado"] == "guardando":
                    esperado = e["resultado"]["bytes"]
                    if parcial.is_file() and parcial.stat().st_size == esperado:
                        os.replace(parcial, destino)
                    if not parcial.exists() and destino.is_file() and destino.stat().st_size == esperado:
                        self.poner(e["id"], "terminada", e["resultado"])
                        continue
                parcial.unlink(missing_ok=True)
            except OSError:  # un archivo en uso o un disco que falta no impide abrir la aplicación
                log.exception("No se pudo recuperar la exportación %s", e["id"])
            self.poner(e["id"], "interrumpida")
