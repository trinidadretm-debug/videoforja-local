"""Estados de la cola en SQLite. Cada función confirma su cambio antes de volver."""
from __future__ import annotations

import json
import re
import sqlite3
import time
from pathlib import Path
from statistics import median

from .. import carpeta
from ..bd import BaseDatos
from ..errores import ErrorUsuario

ahora = lambda: time.strftime("%Y-%m-%dT%H:%M:%S")


def _fila(f: sqlite3.Row) -> dict:
    d = dict(f)
    for campo in ("cambios", "resultado", "error"):
        if d.get(campo):
            d[campo] = json.loads(d[campo])
    return d


class Almacen:
    def __init__(self, bd: BaseDatos, clips: Path):
        self.bd, self.carpeta = bd, clips

    # --- lectura ---
    def trabajo(self, id_: int) -> dict:
        f = self.bd.con.execute("SELECT * FROM trabajos WHERE id=?", (id_,)).fetchone()
        if not f:
            raise ErrorUsuario("Ese trabajo no existe.", "Actualiza la lista.", codigo=404)
        clips = self.bd.con.execute("SELECT * FROM clips WHERE trabajo=? ORDER BY indice", (id_,))
        return {**_fila(f), "clips": [_fila(c) for c in clips]}

    def trabajos(self) -> list[dict]:
        ids = self.bd.con.execute("SELECT id FROM trabajos WHERE oculto=0 ORDER BY orden").fetchall()
        return [self.trabajo(i["id"]) for i in ids]

    def clip(self, id_: int) -> dict:
        f = self.bd.con.execute("SELECT * FROM clips WHERE id=?", (id_,)).fetchone()
        if not f:
            raise ErrorUsuario("Ese clip no existe.", "Actualiza la lista.", codigo=404)
        return _fila(f)

    def siguiente(self) -> dict | None:
        f = self.bd.con.execute("SELECT id FROM trabajos WHERE estado='en_cola' ORDER BY orden LIMIT 1").fetchone()
        return self.trabajo(f["id"]) if f else None

    def en_estado(self, *estados: str) -> list[dict]:
        return [t for t in self.trabajos() if t["estado"] in estados]

    def destino(self, clip: dict) -> Path:
        """En la carpeta elegida, con un nombre que se entienda desde el Explorador."""
        if not (elegida := carpeta.elegida(self.bd)):
            return self.destino_interno(clip)
        nombre = re.sub(r"[^\w-]+", "-", self.trabajo(clip["trabajo"])["ve"][:40]).strip("-")
        return elegida / "clips" / f"{clip['trabajo']:05d}-{nombre}".rstrip("-") / f"{clip['indice'] + 1:03d}-v{clip['version']}.mp4"

    def destino_interno(self, clip: dict) -> Path:
        return self.carpeta / f"{clip['trabajo']:05d}" / f"{clip['indice'] + 1:03d}-v{clip['version']}.mp4"

    def archivo(self, clip: dict) -> Path | None:
        """El resultado guarda una ruta completa si está fuera de la carpeta de datos."""
        return self.carpeta / clip["resultado"]["archivo"] if clip["resultado"] else None

    def ajuste(self, clave: str) -> bool:
        f = self.bd.con.execute("SELECT valor FROM ajustes WHERE clave=?", (clave,)).fetchone()
        return bool(f and f["valor"] == "1")

    # --- cambios ---
    def poner_ajuste(self, clave: str, valor: bool) -> None:
        with self.bd.cambio() as c:
            c.execute("INSERT INTO ajustes VALUES(?,?) ON CONFLICT(clave) DO UPDATE SET valor=excluded.valor",
                      (clave, "1" if valor else "0"))

    def crear(self, *, semillas: list[int], **campos) -> dict:
        with self.bd.cambio() as c:
            orden = c.execute("SELECT COALESCE(MAX(orden),0)+1 FROM trabajos").fetchone()[0]
            campos |= dict(orden=orden, creado=ahora(), actualizado=ahora(), estado="en_cola")
            id_ = c.execute(f"INSERT INTO trabajos({','.join(campos)}) VALUES({','.join('?' * len(campos))})",
                            tuple(campos.values())).lastrowid
            c.executemany("INSERT INTO clips(trabajo,indice,semilla,estado) VALUES(?,?,?,'pendiente')",
                          [(id_, i, s) for i, s in enumerate(semillas)])
        return self.trabajo(id_)

    def _estado(self, c: sqlite3.Connection, id_: int, estado: str, error: dict | None = None) -> None:
        c.execute("UPDATE trabajos SET estado=?, error=?, actualizado=? WHERE id=?",
                  (estado, json.dumps(error, ensure_ascii=False) if error else None, ahora(), id_))

    def poner_estado(self, id_: int, estado: str, error: dict | None = None) -> None:
        with self.bd.cambio() as c:
            self._estado(c, id_, estado, error)

    def poner_nivel(self, id_: int, nivel: int, cambio: str) -> None:
        with self.bd.cambio() as c:
            cambios = json.loads(c.execute("SELECT cambios FROM trabajos WHERE id=?", (id_,)).fetchone()[0])
            c.execute("UPDATE trabajos SET nivel=?, cambios=?, actualizado=? WHERE id=?",
                      (nivel, json.dumps([*cambios, cambio], ensure_ascii=False), ahora(), id_))

    def empezar_clip(self, id_: int) -> None:
        with self.bd.cambio() as c:
            c.execute("UPDATE clips SET estado='generando', error=NULL WHERE id=?", (id_,))

    def terminar_clip(self, id_: int, resultado: dict, medicion: dict | None = None) -> None:
        with self.bd.cambio() as c:
            c.execute("UPDATE clips SET estado='terminado', error=NULL, resultado=? WHERE id=?",
                      (json.dumps(resultado, ensure_ascii=False), id_))
            if medicion:
                medicion = {"fecha": ahora(), **medicion}
                c.execute(f"INSERT INTO mediciones({','.join(medicion)}) VALUES({','.join('?' * len(medicion))})",
                          tuple(medicion.values()))

    def _cerrar_clips(self, c: sqlite3.Connection, trabajo: int, estado: str) -> None:
        """Los clips sin hacer quedan en `estado`; los que ya tenían un video válido lo conservan."""
        for f in c.execute("SELECT * FROM clips WHERE trabajo=? AND estado IN('pendiente','generando')",
                           (trabajo,)).fetchall():
            if f["resultado"]:
                c.execute("UPDATE clips SET estado='terminado', semilla=? WHERE id=?",
                          (json.loads(f["resultado"])["semilla"], f["id"]))
            else:
                c.execute("UPDATE clips SET estado=? WHERE id=?", (estado, f["id"]))

    def cancelar(self, id_: int) -> None:
        """Guarda la cancelación de inmediato: un corte de luz no la deshace."""
        with self.bd.cambio() as c:
            self._cerrar_clips(c, id_, "cancelado")
            quedan = c.execute("SELECT 1 FROM clips WHERE trabajo=? AND estado<>'terminado'", (id_,)).fetchone()
            self._estado(c, id_, "cancelado" if quedan else "terminado")

    def fallar(self, trabajo: int, clip: int | None, error: dict) -> None:
        with self.bd.cambio() as c:
            if clip:
                c.execute("UPDATE clips SET estado='error', error=? WHERE id=?",
                          (json.dumps(error, ensure_ascii=False), clip))
            self._estado(c, trabajo, "error", error)

    def reintentar(self, id_: int) -> dict:
        t = self.trabajo(id_)
        if t["estado"] not in ("error", "cancelado"):
            raise ErrorUsuario("Este trabajo no necesita reintentarse.",
                               "Solo se reintentan los trabajos cancelados o con error.", codigo=409)
        with self.bd.cambio() as c:
            c.execute("UPDATE clips SET estado='pendiente', error=NULL WHERE trabajo=? AND estado<>'terminado'", (id_,))
            self._al_final(c, id_)
        return self.trabajo(id_)

    def regenerar(self, clip: dict, semilla: int, siguientes: bool) -> dict:
        """El video anterior se conserva: la versión nueva va a otro archivo."""
        t = self.trabajo(clip["trabajo"])
        if t["estado"] not in ("terminado", "error", "cancelado"):
            raise ErrorUsuario("El trabajo todavía está en la cola.",
                               "Espera a que termine o cancélalo antes de regenerar un clip.", codigo=409)
        previos = [c for c in t["clips"] if c["indice"] < clip["indice"] and not c["resultado"]]
        if previos:
            raise ErrorUsuario("Falta un clip anterior, del que este continúa.",
                               "Usa Reintentar para hacer los clips en orden.", codigo=409)
        elegidos = [c for c in t["clips"] if c["id"] == clip["id"] or (siguientes and c["indice"] > clip["indice"])]
        with self.bd.cambio() as c:
            for k, e in enumerate(elegidos):
                c.execute("UPDATE clips SET estado='pendiente', error=NULL, version=version+1, semilla=? WHERE id=?",
                          ((semilla + k) % 2**32, e["id"]))
            self._al_final(c, t["id"])
        return self.trabajo(t["id"])

    def ocultar(self, id_: int, oculto: bool) -> dict:
        """Quita un trabajo de la lista, o lo devuelve. Nunca borra videos."""
        if self.trabajo(id_)["estado"] not in ("terminado", "error", "cancelado"):
            raise ErrorUsuario("El trabajo todavía está en la cola.", "Cancélalo antes de quitarlo de la lista.", codigo=409)
        with self.bd.cambio() as c:
            c.execute("UPDATE trabajos SET oculto=? WHERE id=?", (int(oculto), id_))
        return self.trabajo(id_)

    def imagenes_en_uso(self) -> set[str]:
        return {f["imagen"] for f in self.bd.con.execute("SELECT imagen FROM trabajos WHERE imagen IS NOT NULL")}

    def _al_final(self, c: sqlite3.Connection, id_: int) -> None:
        c.execute("UPDATE trabajos SET estado='en_cola', error=NULL, nivel=0, cambios='[]', oculto=0, actualizado=?, "
                  "orden=(SELECT MAX(orden)+1 FROM trabajos) WHERE id=?", (ahora(), id_))

    # --- mediciones ---
    def estimar(self, motor: str, gpu: str, ancho: int, alto: int, fotogramas: int, con_imagen: bool) -> dict | None:
        """Mediana de lo medido en esta GPU con los mismos ajustes; None significa «Sin medir»."""
        filas = self.bd.con.execute(
            "SELECT segundos, vram_mib, ram_mib FROM mediciones WHERE motor=? AND gpu=? AND ancho=? AND alto=? "
            "AND fotogramas=? AND con_imagen=? ORDER BY id DESC LIMIT 20",
            (motor, gpu, ancho, alto, fotogramas, int(con_imagen))).fetchall()
        if not filas:
            return None
        return dict(segundos_por_clip=round(median(f["segundos"] for f in filas), 1), muestras=len(filas),
                    vram_mib=max((f["vram_mib"] for f in filas if f["vram_mib"] is not None), default=None),
                    ram_mib=max(f["ram_mib"] for f in filas))
