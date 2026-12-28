"""Ejecuta las pruebas en varios procesos a la vez. Cada prueba del servicio usa su propia carpeta y puerto."""
import re, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
aqui = Path(__file__).resolve().parent
tareas = []
for f in sorted(aqui.glob("test_*.py")):
    if f.name in ("test_servicio.py", "test_unir.py", "test_exportar.py", "test_editor.py", "test_voz.py", "test_carpeta.py"):
        clase = ""
        for l in f.read_text(encoding="utf-8").splitlines():
            if m := re.match(r"class (\w+)", l): clase = m[1]
            elif m := re.match(r"    def (test_\w+)", l): tareas.append((f, f"{clase}.{m[1]}"))
    else: tareas.append((f, None))
def correr(t):
    return t, subprocess.run([sys.executable, "-X", "utf8", str(t[0]), *([t[1]] if t[1] else [])], capture_output=True, text=True, encoding="utf-8")
total = mal = 0
with ThreadPoolExecutor(8) as grupo:
    for (f, caso), r in grupo.map(correr, tareas):
        m = re.search(r"Ran (\d+) test.*", r.stderr); total += int(m[1]) if m else 0; mal += r.returncode != 0
        print("BIEN" if not r.returncode else "MAL ", f.name, caso or "", m[0] if m else "", flush=True)
        if r.returncode: print(r.stdout + r.stderr)
print(f"{total} pruebas; grupos con fallos: {mal}")
sys.exit(bool(mal))
