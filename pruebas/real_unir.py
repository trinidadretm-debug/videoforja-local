"""Une clips verdaderos del modelo, sin tocar los originales. Uso: real_unir.py <carpeta de datos con clips terminados>... (copia solo lo que necesita)"""
import hashlib, json, sys, tempfile, asyncio, time
from pathlib import Path
sys.path[:0] = [str(Path(__file__).resolve().parent), str(Path(__file__).resolve().parent.parent)]
from servicio.medios.sondear import sondear
from servicio.union import ffmpeg as F
from servicio.union.plan import Elemento, planear
huella = lambda f: hashlib.sha256(f.read_bytes()).hexdigest()
def principal(carpetas):
    clips = sorted(f for c in carpetas for f in Path(c).resolve().rglob("*.mp4")); antes = [huella(f) for f in clips]; mal = 0
    por_tamano = {}
    for f in clips: por_tamano.setdefault((s := sondear(f))["firma"], []).append(f)
    iguales = max(por_tamano.values(), key=len); gpu = F.codificadores(); print("GPU:", gpu, "clips:", len(clips), "iguales:", len(iguales))
    el = lambda f, t="corte": Elemento(str(f), sondear(f), t, 0.5)
    with tempfile.TemporaryDirectory() as t:
        t = Path(t)
        for nombre, els, formato in (("iguales, sin recodificar", [el(f) for f in iguales], "h264"), ("todos, con transiciones", [el(f, x) for f, x in zip(clips, ("cruzado", "negro", "deslizar", "corte") * 9)], "h264"), ("todos en H.265", [el(f) for f in clips], "h265"), ("dos en WebM", [el(f) for f in clips[:2]], "webm")):
            p = planear(els, formato, "original", False); sale = t / "sale.parcial"; i = time.monotonic()
            try: asyncio.run(F.Proceso().correr(F.orden(els, p, formato, None if p.copia else gpu.get(formato), t, 1, sale), p.duracion, lambda x: None))
            except F.ErrorUsuario as e: mal += 1; print("MAL ", nombre, e.causa, e.detalle[:1500]); continue
            r = F.comprobar(sale, p, formato); mal += not r["correcto"]; print("BIEN" if r["correcto"] else "MAL ", nombre, f"{time.monotonic() - i:.1f} s", "copia" if p.copia else "recodifica", json.dumps(r, ensure_ascii=False))
    ok = antes == [huella(f) for f in clips]; print("BIEN" if ok else "MAL ", "los clips originales no cambiaron"); return mal or not ok
if __name__ == "__main__": sys.exit(bool(principal(sys.argv[1:])))
