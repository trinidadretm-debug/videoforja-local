import sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from servicio.equipo import detectar
from servicio.motores.base import Peticion
from servicio.motores.comfy import FALTA_VRAM
from servicio.motores import ltx23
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
    def test_palabras_exactas(self):
        from dataclasses import replace
        def positivo(d): return flujo(replace(P, dice=d), 256, "x")["positivo"]["inputs"]
        self.assertEqual(positivo(""), dict(clip=["clip", 0], video_caption=P.ve, audio_caption=P.oye))
        self.assertIn("says: <S>Hello!<E>", positivo("Hello!")["video_caption"]); self.assertIn("voice", positivo("Hello!")["audio_caption"])
        self.assertIn("dice en español: <S>¡Hola!<E>", positivo("¡Hola!")["video_caption"]); self.assertEqual(Kandinsky6(Path(".")).ajustar(replace(P, dice="a"), 2)[0].dice, "a")
    def test_ltx(self):
        from dataclasses import replace
        m = ltx23.Ltx23(Path("."))
        for imagen in (None, "x.png"):
            f = ltx23.flujo(P, 256, "x", imagen)
            for n in f.values():
                for v in n["inputs"].values():
                    if isinstance(v, list): self.assertIn(v[0], f)
            self.assertEqual(f["juntos"]["inputs"]["video_latent"], ["con_foto" if imagen else "vacio", 0])
        self.assertEqual(ltx23.texto(P), "a Sounds: b"); self.assertIn('Spanish with a neutral Mexican accent, saying: "¡Hola, tú!"', ltx23.texto(replace(P, dice='¡Hola, "tú"!')))
        self.assertNotIn("Spanish", ltx23.texto(replace(P, dice="Hello!"))); self.assertEqual((m.fotogramas_por_clip - 1) % 8, 0)
        for a, b in m.tamanos.values():
            q = m.ajustar(replace(P, ancho=a, alto=b), 2)[0]; self.assertEqual((a % 32, b % 32, q.ancho % 32, q.alto % 32), (0, 0, 0, 0))
        self.assertTrue(all(len(a["sha256"]) == 64 and a["url"].startswith("https://") for a in m.archivos()))
    def test_reparto_entre_clips(self):
        from servicio.habla import repartir
        self.assertEqual(repartir("", 3), ["", "", ""]); self.assertEqual(repartir("a <E>b", 1), ["a Eb"])
        self.assertEqual(repartir("Una. Dos.\n\nTres.", 2), ["Una. Dos.", "Tres."]); self.assertEqual(repartir("Uno. Dos.", 3), ["Uno.", "Dos.", ""])
        self.assertEqual(repartir("a.\nb.\nc.\nd.", 2), ["a. b.", "c. d."]); self.assertEqual(repartir("Hi! I love apples. They are sweet.", 3), ["Hi!", "I love apples.", "They are sweet."])
        largo = " ".join(f"p{i}" for i in range(100))
        for n in (1, 2, 3, 8, 12):
            r = repartir(largo, n); self.assertEqual((len(r), " ".join(r).split()), (n, largo.split())); self.assertEqual(sum(map(bool, r)), min(n, 8))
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
