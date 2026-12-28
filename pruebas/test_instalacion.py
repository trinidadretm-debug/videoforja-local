"""Lo que hace que la aplicación instalada funcione en otra carpeta y sin Python ni Git en el equipo."""
import contextlib, io, os, subprocess, sys, tempfile, unittest, zipfile
from pathlib import Path
from unittest import mock
RAIZ = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(RAIZ), str(RAIZ / "fase1")]
import _winapi, descargar, instalar
from servicio import rutas
from servicio.motores import instalador

class Instalacion(unittest.TestCase):
    def setUp(self): self.t = tempfile.TemporaryDirectory(ignore_cleanup_errors=True); self.d = Path(self.t.name) / "otra carpeta ñ"; self.d.mkdir()
    def tearDown(self): self.t.cleanup()
    def mudar(self):
        with mock.patch.multiple(rutas, RAIZ=self.d, MOTOR=self.d / "motor", BASE_COMFY=self.d / "motor" / "base"): rutas.reparar_mudanza()
    def test_mudar_de_carpeta(self):
        vieja, nueva = self.d.parent / "vieja", self.d / "modelos"; vieja.mkdir(); (vieja / "m.bin").write_bytes(b"x"); nueva.mkdir(); (nueva / "n.bin").write_bytes(b"y"); (self.d / "motor" / "base").mkdir(parents=True)
        enlace = self.d / "motor" / "base" / "models"; _winapi.CreateJunction(str(vieja), str(enlace)); self.mudar()
        self.assertTrue((enlace / "n.bin").is_file()); self.assertTrue((vieja / "m.bin").is_file())  # el enlace cambia; lo que había detrás, no
        voz = self.d / "motor" / "python-voz"; subprocess.run([sys.executable, "-m", "venv", "--without-pip", str(voz)], check=True); f = voz / "pyvenv.cfg"; bueno = f.read_text("utf-8"); self.mudar(); self.assertEqual(f.read_text("utf-8"), bueno)
        f.write_text(bueno.replace(sys.base_prefix, r"Z:\no existe"), "utf-8"); py = str(voz / "Scripts" / "python.exe"); self.assertNotEqual(subprocess.run([py, "-c", ""], capture_output=True).returncode, 0)
        self.mudar(); self.assertEqual(subprocess.run([py, "-c", "import sys;print(sys.prefix)"], capture_output=True, text=True, encoding="mbcs").stdout.strip(), str(voz))
    def test_mudar_sin_nada_instalado(self): self.mudar(); self.assertEqual(list(self.d.iterdir()), [])
    def test_la_instalada_no_descarga_ffmpeg(self):
        m = RAIZ / "manifiestos" / "fase1.json"; todos = instalador.leer_manifiesto(m)["archivos"]; (self.d / "python").mkdir(); (self.d / "python" / "python.exe").write_bytes(b"")
        with mock.patch.object(instalador, "RAIZ", self.d): menos = instalador.leer_manifiesto(m)["archivos"]
        self.assertEqual([a["destino"] for a in todos if a not in menos], ["motor/descargas/ffmpeg.zip"])
        pedidos = []
        with mock.patch.object(descargar, "RAIZ", self.d), mock.patch.object(descargar, "descargar", lambda a: pedidos.append(a["destino"]) or "ok"), mock.patch.object(sys, "argv", ["x", str(m)]), contextlib.redirect_stdout(io.StringIO()): self.assertEqual(descargar.main(), 0)
        self.assertEqual(sorted(pedidos), sorted(a["destino"] for a in menos))
    def test_detener_cierra_tambien_los_hijos(self):
        import psutil
        p = subprocess.Popen([sys.executable, "-c", "import subprocess,sys;p=subprocess.Popen([sys.executable,'-c','import time;time.sleep(60)']);print(p.pid,flush=True);p.wait()"], stdout=subprocess.PIPE, text=True)
        hijo = psutil.Process(int(p.stdout.readline())); instalador.matar(p.pid); p.wait(10); p.stdout.close(); hijo.wait(10); self.assertFalse(hijo.is_running()); instalador.matar(p.pid)
    def test_avisa_si_falta_visual_c(self):
        self.assertEqual(instalador.falta_visual_c(), [])
        with mock.patch.dict(os.environ, {"SystemRoot": str(self.d)}): self.assertIn("aka.ms", instalador.falta_visual_c()[0]["que_hacer"])
    def test_nodo_incluido_sin_git(self):
        nodo = dict(nombre="n", commit="abc", repo="https://x.invalid/x", subcarpeta="s"); inc = self.d / "nodos" / "n"; inc.mkdir(parents=True); (inc / "a.py").write_text("1"); (inc / ".commit").write_text("abc"); usados = []
        with mock.patch.multiple(instalar, RAIZ=self.d, MOTOR=self.d / "motor", BASE=self.d / "motor" / "base", ejecutar=lambda *a, **k: usados.append(str(a[0]))): instalar.instalar_nodo(nodo); instalar.instalar_nodo(nodo)
        self.assertEqual((self.d / "motor" / "base" / "custom_nodes" / "n" / ".commit").read_text(), "abc"); self.assertEqual(len(usados), 1); self.assertNotIn("git", usados)
    def test_descomprimir(self):
        z = self.d / "a.zip"
        with zipfile.ZipFile(z, "w") as f: f.writestr("dentro/x.txt", "hola")
        instalar.extraer(z, self.d / "sale"); self.assertEqual((self.d / "sale" / "x.txt").read_text(), "hola"); self.assertFalse((self.d / "_x").exists())
        malo = self.d / "malo.7z"; malo.write_bytes(b"no es un 7z" * 50)
        with mock.patch.dict(os.environ, {"ProgramFiles": str(self.d), "ProgramFiles(x86)": str(self.d)}), self.assertRaisesRegex(SystemExit, "ERROR: .*7-zip.org"): instalar.extraer(malo, self.d / "mal")
        self.assertFalse((self.d / "mal").exists())
if __name__ == "__main__": unittest.main()
