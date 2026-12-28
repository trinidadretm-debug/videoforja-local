"""Prueba corta con la GPU: cierre forzado, cancelación y muerte del motor a mitad de un clip."""
import subprocess, sys, tempfile, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import psutil
from cliente import Servicio
T0 = time.monotonic(); mal = 0
def exige(ok, texto):
    global mal; mal += not ok; print(f"[{time.monotonic() - T0:4.0f} s]", "BIEN" if ok else "MAL ", texto, flush=True)
def motores(): return [p.pid for p in psutil.process_iter(["cmdline"]) if any("ComfyUI" in x and x.endswith("main.py") for x in p.info["cmdline"] or [])]
with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
    s = Servicio(d, ("-m", "servicio")).abrir()
    estado = lambda: s.pedir("GET", "/api/estado")[1]
    def generando(): s.hasta(lambda: (p := estado()["progreso"]) and p["etapa"] == "Generando" and (p["paso"] or 0) >= 1, 150, 0.5)
    try:
        t = s.pedir("POST", "/api/trabajos", dict(motor="kandinsky6-lite-distill", ve="A sailboat on a calm lake", formato="1:1", semilla=9))[1]["id"]
        generando(); s.matar(); time.sleep(2); exige(not motores(), "al matar el servicio se cierra también ComfyUI")
        s.abrir(); exige(s.trabajo(t)["estado"] == "interrumpido" and estado()["recuperacion"]["pendiente"], "al reabrir, el trabajo real espera para continuar")
        s.pedir("POST", "/api/recuperacion", dict(accion="continuar")); generando(); exige(True, "continúa y vuelve a generar")
        m, t1 = motores(), time.monotonic(); s.pedir("POST", f"/api/trabajos/{t}/cancelar")
        s.hasta(lambda: estado()["cola"]["activo"] is None, 40)
        exige(s.trabajo(t)["estado"] == "cancelado", f"cancelado en {time.monotonic() - t1:.1f} s; motor {'abierto' if motores() == m else 'cerrado por no responder'}")
        s.pedir("POST", f"/api/trabajos/{t}/reintentar"); generando()
        for x in motores(): psutil.Process(x).kill()
        s.hasta(lambda: s.trabajo(t)["estado"] == "error", 30); exige(estado()["cola"]["activo"] is None, f"muere el motor y el servicio sigue: {s.trabajo(t)['error']['causa']}")
        s.pedir("POST", f"/api/trabajos/{t}/reintentar")
        r = s.hasta(lambda: (x := s.trabajo(t))["estado"] in ("terminado", "error") and x, 400, 0.5)
        exige(r["estado"] == "terminado" and r["clips"][0]["resultado"]["verificacion"]["correcto"], f"al reintentar enseguida, el clip se completa: {r['error'] or r['clips'][0]['resultado']['segundos']}")
    finally:
        s.apagar(); time.sleep(1); exige(not motores(), "al apagar no queda ningún motor")
sys.exit(bool(mal))
