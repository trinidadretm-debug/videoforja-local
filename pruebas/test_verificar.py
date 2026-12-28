import subprocess, sys, tempfile, unittest
from pathlib import Path
RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))
from servicio.medios.verificar import BIN, comprobar_clip

@unittest.skipUnless((BIN / "ffmpeg.exe").exists(), "FFmpeg no está instalado")
class Pruebas(unittest.TestCase):
    def setUp(self):
        self.t = tempfile.TemporaryDirectory(); self.f = Path(self.t.name) / "c.mp4"
    def tearDown(self): self.t.cleanup()
    def crear(self, video="testsrc2=s=128x128:r=24:d=3", audio="sine=440:d=3"):
        ent = ["-f", "lavfi", "-i", video] + (["-f", "lavfi", "-i", audio] if audio else [])
        subprocess.run([str(BIN / "ffmpeg.exe"), "-v", "error", "-y", *ent, "-pix_fmt", "yuv420p", str(self.f)], check=True)
        return comprobar_clip(self.f, 128, 128, 72)
    def test_bueno(self):
        r = self.crear(); self.assertTrue(r["correcto"], r)
    def test_sin_audio(self):
        self.assertIn("No hay pista de audio.", self.crear(audio=None)["problemas"])
    def test_silencio(self):
        self.assertIn("El audio está en silencio.", self.crear(audio="anullsrc=d=3")["avisos"])
    def test_negro(self):
        self.assertIn("La imagen es negra durante más de 1 s.", self.crear(video="color=black:s=128x128:r=24:d=3")["avisos"])
    def test_congelado(self):
        self.assertIn("La imagen se queda congelada más de 2 s.", self.crear(video="color=red:s=128x128:r=24:d=3")["avisos"])
    def test_desfase(self):
        self.assertIn("El video y el audio difieren 100 ms o más.", self.crear(audio="sine=440:d=2")["problemas"])
    def test_truncado(self):
        self.crear(); b = self.f.read_bytes(); self.f.write_bytes(b[: len(b) // 2])
        self.assertFalse(comprobar_clip(self.f)["correcto"])

if __name__ == "__main__": unittest.main()
