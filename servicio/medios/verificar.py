"""Comprueba con ffprobe y ffmpeg que un clip tiene video y sonido reales."""
from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path

BIN = Path(__file__).resolve().parents[2] / "motor" / "ffmpeg" / "bin"
SIN_VENTANA = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def _correr(programa: str, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run([str(BIN / f"{programa}.exe"), *args], capture_output=True, text=True,
                          encoding="utf-8", errors="replace", creationflags=SIN_VENTANA)


def comprobar_clip(ruta: Path, ancho: int | None = None, alto: int | None = None, fotogramas: int | None = None) -> dict:
    """`problemas`: el archivo no sirve. `avisos`: es válido, pero el contenido puede no ser el esperado."""
    problemas: list[str] = []
    avisos: list[str] = []
    r = _correr("ffprobe", "-v", "error", "-count_frames", "-show_streams", "-show_format", "-of", "json", str(ruta))
    if r.returncode:
        return dict(correcto=False, avisos=[], problemas=["ffprobe no pudo leer el archivo: " + r.stderr.strip()])
    d = json.loads(r.stdout)
    video = next((s for s in d["streams"] if s["codec_type"] == "video"), None)
    audio = next((s for s in d["streams"] if s["codec_type"] == "audio"), None)
    info: dict = {}
    if video:
        info["video"] = dict(codec=video["codec_name"], ancho=video["width"], alto=video["height"],
                             fps=video["r_frame_rate"], fotogramas=int(video["nb_read_frames"]),
                             duracion=float(video["duration"]))
        if ancho and (video["width"], video["height"]) != (ancho, alto):
            problemas.append("La resolución no es la pedida.")
        if fotogramas and int(video["nb_read_frames"]) != fotogramas:
            problemas.append("Faltan o sobran fotogramas.")
    else:
        problemas.append("No hay pista de video.")
    if audio:
        info["audio"] = dict(codec=audio["codec_name"], hz=int(audio["sample_rate"]), canales=audio["channels"],
                             duracion=float(audio["duration"]))
    else:
        problemas.append("No hay pista de audio.")
    # Decodifica todo el archivo: detecta daños, audio en silencio e imagen negra o congelada.
    filtros = [*(["-map", "0:a:0", "-af", "volumedetect"] if audio else []),
               *(["-map", "0:v:0", "-vf", "blackdetect=d=1,freezedetect=n=0.001:d=2"] if video else [])]
    r = _correr("ffmpeg", "-hide_banner", "-nostdin", "-i", str(ruta), *filtros, "-f", "null", "-")
    if r.returncode or "Error while decoding" in r.stderr:
        problemas.append("El archivo no se decodifica completo.")
    if audio and (m := re.search(r"mean_volume: (\S+) dB.*?max_volume: (\S+) dB", r.stderr, re.S)):
        info["audio"].update(volumen_medio_db=float(m[1]), volumen_maximo_db=float(m[2]))
        if float(m[2]) < -60:
            avisos.append("El audio está en silencio.")
    if "black_start" in r.stderr:
        avisos.append("La imagen es negra durante más de 1 s.")
    if "freeze_start" in r.stderr:
        avisos.append("La imagen se queda congelada más de 2 s.")
    if video and audio:
        info["diferencia_ms"] = round(abs(info["video"]["duracion"] - info["audio"]["duracion"]) * 1000)
        if info["diferencia_ms"] >= 100:
            problemas.append("El video y el audio difieren 100 ms o más.")
    return dict(correcto=not problemas, problemas=problemas, avisos=avisos, **info)


if __name__ == "__main__":
    informe = comprobar_clip(Path(sys.argv[1]))
    print(json.dumps(informe, ensure_ascii=False, indent=2))
    sys.exit(0 if informe["correcto"] else 1)
