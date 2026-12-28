"""Prueba larga con la GPU y Kandinsky de verdad (unos 15 min). Usa datos/prueba-fase2, no los trabajos de la persona."""
import json, subprocess, sys, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent)); sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import psutil
from cliente import Servicio
from servicio.medios.verificar import BIN, comprobar_clip
RAIZ = Path(__file__).resolve().parent.parent; D = RAIZ / "datos" / "prueba-fase2"; D.mkdir(parents=True, exist_ok=True)
T0 = time.monotonic(); informe = {}
def di(*a): print(f"[{time.monotonic() - T0:6.0f} s]", *a, flush=True)
def exige(ok, texto): di("BIEN" if ok else "MAL ", texto); informe[texto] = bool(ok)
def motores(): return [p.pid for p in psutil.process_iter(["cmdline"]) if any("ComfyUI" in x and x.endswith("main.py") for x in p.info["cmdline"] or [])]
s = Servicio(D, ("-m", "servicio")).abrir()
def crear(**k):
    c, t = s.pedir("POST", "/api/trabajos", dict(motor="kandinsky6-lite-distill", **k)); assert c == 201, t; return t["id"]
def paso(id_, indice, minimo, limite=900):
    def ver():
        p = s.pedir("GET", "/api/estado")[1]["progreso"]
        return p and p["trabajo"] == id_ and p["indice"] == indice and p["etapa"] == "Generando" and (p["paso"] or 0) >= minimo
    s.hasta(ver, limite, 0.5)
def fin(id_, limite=900): return s.hasta(lambda: (t := s.trabajo(id_))["estado"] in ("terminado", "error", "cancelado") and t, limite, 0.5)
foto = D / "faro.png"
if not foto.exists():
    subprocess.run([str(BIN / "ffmpeg.exe"), "-v", "error", "-y", "-ss", "2", "-i", str(next((RAIZ / "datos/clips").glob("*faro-en.mp4"))), "-frames:v", "1", str(foto)], check=True)
try:
    assert not s.trabajo(1).get("id"), "datos/prueba-fase2 ya tiene trabajos de otra prueba"
    a = crear(ve="A red vintage tram moves slowly through a rainy city street at night, neon reflections on the wet pavement. Realistic, cinematic.",
              oye="Rain, tram wheels rumbling on rails, a tram bell.", duracion=10, semilla=7)
    b = crear(ve="The lighthouse beam rotates while waves break against the rocks at sunset. Realistic.", oye="Waves crashing, wind.", formato="1:1", semilla=8, imagen=str(foto))
    di("trabajos creados"); paso(a, 0, 1, 210); di("primer paso; aviso:", s.pedir("GET", "/api/estado")[1]["progreso"]["aviso"]); paso(a, 1, 3); t = s.trabajo(a); hecho = t["clips"][0]
    f = D / "clips" / hecho["resultado"]["archivo"]; antes = (f.read_bytes(), f.stat().st_mtime_ns)
    di("clip 1 terminado, clip 2 a medias:", hecho["resultado"]["segundos"], "s; motores", motores())
    s.matar(); time.sleep(2); exige(not motores(), "al matar el servicio también se cierra ComfyUI")
    s.abrir(); r = s.pedir("GET", "/api/recuperacion")[1]; di(r)
    exige(r["pendiente"] and r["clips_conservados"] == 1 and s.trabajo(a)["estado"] == "interrumpido", "al reabrir ofrece continuar")
    s.pedir("POST", "/api/recuperacion", dict(accion="continuar")); t = fin(a)
    exige(t["estado"] == "terminado" and t["clips"][0] == hecho and (f.read_bytes(), f.stat().st_mtime_ns) == antes, "el clip terminado no se repitió y el segundo se completó")
    t = fin(b); exige(t["estado"] == "terminado", "la cola siguió con el trabajo de imagen inicial")
    c = crear(ve="A sailboat on a calm lake", formato="1:1", semilla=9); paso(c, 0, 2); m = motores(); t1 = time.monotonic()
    s.pedir("POST", f"/api/trabajos/{c}/cancelar"); di("cancelar tardó", round(time.monotonic() - t1, 1), "s")
    exige(s.trabajo(c)["estado"] == "cancelado" and motores() == m, "cancela sin cerrar el motor")
    s.hasta(lambda: s.pedir("GET", "/api/estado")[1]["cola"]["activo"] is None, 30)
    s.pedir("POST", f"/api/trabajos/{c}/reintentar"); paso(c, 0, 2)
    for x in motores(): psutil.Process(x).kill()
    t = fin(c); exige(t["estado"] == "error" and s.pedir("GET", "/api/estado")[0] == 200, "si el motor muere, el servicio sigue y lo explica"); di(t["error"])
    s.hasta(lambda: s.pedir("GET", "/api/estado")[1]["cola"]["activo"] is None, 30)
    s.pedir("POST", f"/api/trabajos/{c}/reintentar"); t = fin(c); exige(t["estado"] == "terminado", "tras reintentar, el clip se completa")
    for t in s.pedir("GET", "/api/trabajos")[1]:
        for k in t["clips"]:
            q = k["resultado"]; v = comprobar_clip(D / "clips" / q["archivo"], q["ancho"], q["alto"], 121)
            di(q["archivo"], q["ancho"], q["alto"], q["segundos"], "s", q["pico"], v["problemas"], v["avisos"], v["diferencia_ms"], "ms"); exige(v["correcto"], f"ffprobe {q['archivo']}")
finally:
    s.apagar(); time.sleep(1); exige(not motores(), "al apagar no queda ningún motor")
print(json.dumps(informe, ensure_ascii=False, indent=1)); sys.exit(not all(informe.values()))
