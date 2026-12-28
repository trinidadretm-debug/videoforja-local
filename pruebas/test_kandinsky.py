import sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from servicio.equipo import detectar
from servicio.motores.base import Peticion
from servicio.motores.comfy import FALTA_VRAM
from servicio.motores.kandinsky6 import Kandinsky6, flujo

P = Peticion("a", "b", 768, 512, 121, 1)
class Pruebas(unittest.TestCase):
    def test_reintentos(self):
        m = Kandinsky6(Path("."))
        self.assertEqual(m.ajustar(P, 0), (P, None)); self.assertEqual(m.ajustar(P, 1)[0], P)
        q, cambio = m.ajustar(P, 2); self.assertEqual((q.ancho, q.alto), (576, 384)); self.assertIn("576 x 384", cambio)
    def test_detecta_falta_de_vram(self):
        self.assertTrue(FALTA_VRAM.search("torch.OutOfMemoryError: Allocation on device 0")); self.assertFalse(FALTA_VRAM.search("ValueError: bad shape"))
    def test_flujos_conectados(self):
        for imagen in (None, "x.png"):
            f = flujo(P, 256, "x", imagen)
            for n in f.values():
                for v in n["inputs"].values():
                    if isinstance(v, list): self.assertIn(v[0], f)
        self.assertEqual(f["audio"]["inputs"]["joint_latent"], ["sin_foto", 0]); self.assertEqual(f["muestreo"]["inputs"]["negative"], ["con_foto", 1])
    def test_tamanos_validos(self):
        for a, b in Kandinsky6.tamanos.values(): self.assertEqual((a % 16, b % 16), (0, 0))
    def test_equipo(self):
        e = detectar(); self.assertTrue(e["gpu"]); self.assertGreater(e["ram_total_mib"], 0)
        amd = dict(marca="AMD", gpu="Radeon", vram_total_mib=8192); self.assertIn("NVIDIA", Kandinsky6(Path(".")).check_requirements(amd)[0]["causa"])
    def test_no_reutiliza_un_motor_que_no_contesta(self):
        import asyncio, subprocess
        from servicio.motores.comfy import Comfy, _puerto_libre
        c = Comfy(Path(".")); c.url = f"http://127.0.0.1:{_puerto_libre()}"
        c.proceso = p = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
        async def ver():
            self.assertFalse(await c._responde()); await c.cerrar(); self.assertIsNotNone(p.poll()); await c.cerrar()
        asyncio.run(ver())
if __name__ == "__main__": unittest.main()
