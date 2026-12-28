"""Lee con ffprobe lo que hace falta para unir un video. Nunca cambia el archivo."""
from __future__ import annotations

import json
from fractions import Fraction
from pathlib import Path

from ..errores import ErrorUsuario
from .verificar import _correr

EXTENSIONES = {".mp4", ".m4v", ".mov", ".mkv", ".webm", ".avi"}
SONIDOS = {".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg", ".opus"}
# Solo archivos de este equipo y contenedores de video: una lista de reproducción disfrazada no puede abrir otras cosas.
SEGURO = ("-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,avi,mp3,wav,flac,ogg,aac")
MARCA_IA = "Generado con IA"
COMUNES = [Fraction(24000, 1001), Fraction(24), Fraction(25), Fraction(30000, 1001), Fraction(30), Fraction(50),
           Fraction(60000, 1001), Fraction(60)]


def _num(x) -> float | None:
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


def _razon(texto: str | None) -> Fraction | None:
    try:
        r = Fraction(texto or "")
    except (ValueError, ZeroDivisionError):
        return None
    return r if r > 0 else None


def finales(ruta: Path, *seguro: str) -> dict[int, dict]:
    """Recorre los paquetes: cuántos hay en cada pista y en qué segundo termina."""
    r = _correr("ffprobe", "-v", "error", *seguro, "-show_entries", "packet=stream_index,pts_time,duration_time,flags",
                "-of", "csv=p=0", str(ruta))
    pistas: dict[int, dict] = {}
    for linea in r.stdout.splitlines():
        campos = linea.split(",")
        if len(campos) < 4 or not campos[0].isdigit() or "D" in campos[3]:  # D: relleno que no se reproduce
            continue
        p = pistas.setdefault(int(campos[0]), dict(paquetes=0, fin=0.0))
        p["paquetes"] += 1
        if (pts := _num(campos[1])) is not None:
            p["fin"] = max(p["fin"], pts + (_num(campos[2]) or 0))
    return pistas


def _solo_sonido(ruta: Path, formato: dict, a: dict, mal) -> dict:
    dura = _num(formato.get("duration")) or finales(ruta, *SEGURO).get(a["index"], {}).get("fin")
    if not dura or dura <= 0:
        raise mal(f"«{ruta.name}» no tiene una duración válida.")
    return dict(contenedor=formato["format_name"].split(",")[0], duracion=dura, inicio=_num(formato.get("start_time")) or 0,
                ia=MARCA_IA in " ".join(str(x) for x in formato.get("tags", {}).values()), video=None, firma="", copiable=False,
                audio=dict(pista=a["index"], codec=a["codec_name"], hz=int(a["sample_rate"]), canales=a["channels"]))


def sondear(ruta: Path, admite_sonido: bool = False) -> dict:
    mal = lambda causa, detalle="": ErrorUsuario(causa, "Elige otro archivo que se reproduzca bien." if admite_sonido else
                                                 "Elige otro video MP4, MOV, MKV, WebM o AVI que se reproduzca bien.", detalle)
    r = _correr("ffprobe", "-v", "error", *SEGURO, "-show_streams", "-show_format", "-show_data_hash", "sha256", "-of", "json", str(ruta))
    try:
        d = json.loads(r.stdout or "{}")
    except ValueError:
        d = {}
    pistas = d.get("streams", [])
    if r.returncode or not pistas:
        raise mal(f"No se pudo leer «{ruta.name}»: está dañado, incompleto o no es un archivo que se admita.", r.stderr)
    v = next((s for s in pistas if s["codec_type"] == "video" and not s["disposition"].get("attached_pic")), None)
    a = next((s for s in pistas if s["codec_type"] == "audio" and int(s.get("sample_rate") or 0) and s.get("channels")), None)
    if admite_sonido and a and (not v or not v.get("width")):
        return _solo_sonido(ruta, d["format"], a, mal)
    if not v or not v.get("width") or v.get("codec_name") in (None, "unknown"):
        raise mal(f"«{ruta.name}» no tiene imagen de video.")
    formato = d["format"]
    fin_de = lambda s: (_num(s["duration"]) + (_num(s.get("start_time")) or 0)) if _num(s.get("duration")) else None
    fin_v, fin_a = fin_de(v), fin_de(a) if a else None
    if fin_v is None or (a and fin_a is None):  # MKV y WebM no guardan la duración de cada pista
        f = finales(ruta, *SEGURO)
        fin_v = fin_v or f.get(v["index"], {}).get("fin")
        fin_a = fin_a or (a and f.get(a["index"], {}).get("fin"))
    if not fin_v or fin_v <= 0:
        raise mal(f"«{ruta.name}» no tiene una duración válida.")
    cero = _num(formato.get("start_time")) or 0
    fin_v, fin_a = fin_v - cero, fin_a and fin_a - cero
    giro = next((round(x["rotation"]) % 360 for x in v.get("side_data_list", []) if "rotation" in x), 0)
    sar = _razon((v.get("sample_aspect_ratio") or "").replace(":", "/")) or Fraction(1)
    ancho, alto = round(v["width"] * sar), v["height"]
    if giro in (90, 270):
        ancho, alto = alto, ancho
    real, media = _razon(v.get("r_frame_rate")), _razon(v.get("avg_frame_rate"))
    variable = not real or not media or abs(real - media) / real > 0.001
    fps = min(COMUNES, key=lambda c: abs(c - (media or real or 30))) if variable else real
    firma_v = [v.get(k) for k in ("codec_name", "profile", "pix_fmt", "width", "height", "sample_aspect_ratio", "r_frame_rate", "time_base",
                                  "field_order", "color_range", "color_space", "color_transfer", "color_primaries", "extradata_hash")]
    etiquetas = " ".join(str(x) for x in formato.get("tags", {}).values())
    # Un audio más largo que la imagen no se corta: se mantiene el último fotograma.
    duracion = fin_a if fin_a and fin_a > fin_v + 0.1 else fin_v
    return dict(
        contenedor=formato["format_name"].split(",")[0], duracion=duracion, ia=MARCA_IA in etiquetas, inicio=cero,
        video=dict(pista=v["index"], codec=v["codec_name"], ancho=ancho, alto=alto, fps=str(fps), giro=giro,
                   entrelazado=v.get("field_order") not in (None, "progressive", "unknown"),
                   hdr=v.get("color_transfer") in ("smpte2084", "arib-std-b67"),
                   hd_sin_matriz=v.get("color_space") in (None, "unknown") and v["height"] >= 720 and (v.get("pix_fmt") or "").startswith("yuv")),
        audio=a and dict(pista=a["index"], codec=a["codec_name"], hz=int(a["sample_rate"]), canales=a["channels"]),
        # La imagen se puede copiar sin recodificar solo si nada de esto cambia entre un video y otro.
        firma=json.dumps(firma_v),
        copiable=not variable and not giro and abs((_num(v.get("start_time")) or 0) - cero) < 0.001 and duracion == fin_v)
