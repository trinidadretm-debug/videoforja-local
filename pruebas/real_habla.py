"""Con la GPU: un video de dos clips en el que se habla. Whisper comprueba las palabras y el idioma de cada uno (3 minutos con LTX, 8 con Kandinsky).

Uso: real_habla.py [kandinsky]. Con LTX-2.3 se habla en español; con Kandinsky, en inglés."""
import re, subprocess, sys, tempfile
from pathlib import Path
RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from cliente import Servicio
KANDINSKY = "kandinsky" in sys.argv
MOTOR, IDIOMA, FRASES = (("kandinsky6-lite-distill", "en", ["Hello! This apple is really good.", "Now I will walk home with my dog."]) if KANDINSKY else
                         ("ltx-2.3-destilado", "es", ["¡Hola! Esta manzana está muy rica.", "Ahora voy a caminar a casa con mi perro."]))
OYE = """import sys,numpy as np
from faster_whisper import WhisperModel
a=np.frombuffer(sys.stdin.buffer.read(),np.int16).astype(np.float32)/32768
s,i=WhisperModel(sys.argv[1],device="cpu",compute_type="int8").transcribe(a); print(i.language+"|"+" ".join(x.text for x in s))"""
palabras = lambda x: re.findall(r"\w+", x.lower())
mal = 0
with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
    s = Servicio(d, ("-m", "servicio")).abrir()
    try:
        c, t = s.pedir("POST", "/api/trabajos", dict(motor=MOTOR, ve="Una mujer adulta en un parque con una manzana habla a la cámara. Plano medio, luz de día.",
                                                    oye="Pájaros suaves.", dice="\n".join(FRASES), duracion=10, semilla=77)); assert c == 201, t
        t = s.hasta(lambda: (x := s.trabajo(t["id"]))["estado"] in ("terminado", "error") and x, 1500, 2); assert t["estado"] == "terminado", t["error"]
        ff = next((RAIZ / "motor" / "ffmpeg").rglob("ffmpeg.exe"))
        for clip, frase in zip(sorted(Path(d).glob("**/00[0-9]-v1.mp4")), FRASES, strict=True):
            pcm = subprocess.run([ff, "-v", "error", "-i", clip, "-ac", "1", "-ar", "16000", "-f", "s16le", "-"], capture_output=True, check=True).stdout
            idioma, dicho = subprocess.run([RAIZ / "motor/python-voz/Scripts/python.exe", "-X", "utf8", "-c", OYE, RAIZ / "modelos/whisper/large-v3-turbo"],
                                           input=pcm, capture_output=True, check=True).stdout.decode().strip().split("|", 1)
            ok = idioma == IDIOMA and palabras(dicho) == palabras(frase); mal += not ok; print("BIEN" if ok else "MAL ", idioma, dicho, flush=True)
    finally: s.apagar()
sys.exit(bool(mal))
