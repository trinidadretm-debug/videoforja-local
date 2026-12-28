"""Crea videos con un destello y un pitido en el mismo instante, y mide cuándo suenan y se ven en el resultado."""
import array, subprocess, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from servicio.medios.verificar import BIN
def ff(*a): subprocess.run([str(BIN / "ffmpeg.exe"), "-v", "error", "-nostdin", "-y", *map(str, a)], check=True)
def crear(ruta, w=640, h=360, fps="24", dur=3, en=1.0, audio=("aac", 44100, 1), video=("libx264",), extra=(), color="black", salida=()):
    """Destello blanco y pitido de 0,2 s que empiezan en `en`."""
    v = f"color={color}:s={w}x{h}:r={fps}:d={dur},drawbox=c=white:t=fill:enable='between(t,{en},{en + .2})',format=yuv420p"
    a = [] if not audio else ["-f", "lavfi", "-i", f"sine=1000:r={audio[1]}:d={dur},volume='if(between(t,{en},{en + .2}),1,0)':eval=frame"]
    ff("-f", "lavfi", "-i", v, *a, *extra, "-t", dur, "-c:v", *video, *(["-c:a", audio[0], "-ac", audio[2], "-ar", audio[1]] if audio else []), *salida, ruta)
    return Path(ruta)
def medir(ruta, fps):
    """(instantes de los destellos, instantes de los pitidos)"""
    y = subprocess.run([str(BIN / "ffmpeg.exe"), "-v", "error", "-i", str(ruta), "-map", "0:v:0", "-vf", "scale=1:1:flags=area,format=gray", "-fps_mode", "passthrough", "-f", "rawvideo", "-"], capture_output=True, check=True).stdout
    p = subprocess.run([str(BIN / "ffmpeg.exe"), "-v", "error", "-i", str(ruta), "-map", "0:a:0", "-af", "aresample=async=1:first_pts=0", "-ac", "1", "-ar", "8000", "-f", "s16le", "-"], capture_output=True, check=True).stdout
    s = array.array("h", p); paso = 16
    son = [max(map(abs, s[i:i + paso])) > 600 for i in range(0, len(s) - paso, paso)]
    # Un pitido nuevo es sonido tras 0,1 s de silencio.
    pit = [i * paso / 8000 for i in range(len(son)) if son[i] and not any(son[max(0, i - 50):i])]
    des = [i / fps for i in range(len(y)) if y[i] > 50 and (i == 0 or y[i - 1] <= 50)]
    return des, pit
