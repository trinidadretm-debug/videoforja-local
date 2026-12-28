"""Programa aparte: escucha un sonido y escribe las palabras con sus tiempos. Lo ejecuta motor/python-voz, no el servicio.

Uso: transcribir.py <sonido f32le, 16 kHz, un canal> <carpeta del modelo> <idioma o «auto»> <hilos>
Cada línea de la salida es un JSON: {"idioma"}, {"hasta", "palabras": [[inicio, fin, texto], …]} o {"fin": true}."""
import json
import os
import sys

os.environ["HF_HUB_OFFLINE"] = "1"  # nunca busca nada en internet
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"


def decir(**x) -> None:
    print(json.dumps(x), flush=True)


def main(sonido: str, modelo: str, idioma: str, hilos: str) -> None:
    import numpy as np
    from faster_whisper import WhisperModel
    audio = np.fromfile(sonido, dtype=np.float32)
    m = WhisperModel(modelo, device="cpu", compute_type="int8", cpu_threads=int(hilos), local_files_only=True)
    # Sin apoyarse en lo anterior: en grabaciones con ruido evita que repita la misma frase sin parar.
    trozos, info = m.transcribe(audio, language=None if idioma == "auto" else idioma, word_timestamps=True, vad_filter=True,
                                condition_on_previous_text=False)
    decir(idioma=info.language)
    for t in trozos:
        # Whisper inventa frases sobre ruido o música: son las que él mismo marca como improbables.
        if t.no_speech_prob > 0.6 and t.avg_logprob < -0.8:
            continue
        decir(hasta=round(float(t.end), 3), palabras=[[round(float(p.start), 3), round(float(p.end), 3), p.word] for p in t.words or []])
    decir(fin=True)


if __name__ == "__main__":
    main(*sys.argv[1:])
