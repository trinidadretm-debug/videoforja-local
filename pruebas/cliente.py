"""Arranca, mata y consulta el servicio desde las pruebas."""
import json, os, subprocess, sys, time, urllib.error, urllib.request
from pathlib import Path
import psutil
AQUI = Path(__file__).resolve().parent

class Servicio:
    def __init__(self, datos, orden=(str(AQUI / "arrancar_prueba.py"),)):
        self.datos, self.orden, self.p = Path(datos), orden, None
    def abrir(self, espera=40):
        con = self.datos / "servicio.json"; con.unlink(missing_ok=True)
        self.p = subprocess.Popen([sys.executable, *self.orden], cwd=AQUI.parent, stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL, env={**os.environ, "VIDEOFORJA_DATOS": str(self.datos)}, creationflags=0x08000000)
        fin = time.monotonic() + espera
        while time.monotonic() < fin:
            if con.exists():
                self.con = json.loads(con.read_text())
                try: self.pedir("GET", "/api/estado"); return self
                except OSError: pass
            if self.p.poll() is not None: raise RuntimeError(f"El servicio salió con {self.p.returncode}")
            time.sleep(0.1)
        raise TimeoutError("El servicio no abrió")
    def pedir(self, metodo, ruta, cuerpo=None, token=None, **cab):
        """Devuelve (código, contenido)."""
        r = urllib.request.Request(f"http://127.0.0.1:{self.con['puerto']}{ruta}", method=metodo,
            data=json.dumps(cuerpo).encode() if cuerpo is not None else None,
            headers={"Authorization": f"Bearer {token or self.con['token']}", "Content-Type": "application/json", **cab})
        try:
            with urllib.request.urlopen(r, timeout=30) as x: c, b = x.status, x.read()
        except urllib.error.HTTPError as e: c, b = e.code, e.read()
        try: return c, json.loads(b)
        except ValueError: return c, b
    def trabajo(self, id_): return self.pedir("GET", f"/api/trabajos/{id_}")[1]
    def hasta(self, cond, limite=30, cada=0.05):
        fin = time.monotonic() + limite
        while time.monotonic() < fin:
            if (v := cond()): return v
            time.sleep(cada)
        raise AssertionError("No se cumplió a tiempo")
    def matar(self):
        """Cierre a la fuerza, como un corte de luz para el proceso. Mata solo el servicio, no a sus hijos."""
        psutil.Process(self.con["pid"]).kill(); self.p.wait(20)
    def apagar(self):
        if self.p and self.p.poll() is None:
            try: self.pedir("POST", "/api/apagar"); self.p.wait(20)
            except (OSError, subprocess.TimeoutExpired): self.matar()
