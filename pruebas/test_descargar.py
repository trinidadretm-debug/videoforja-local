import hashlib, http.server, sys, tempfile, threading, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "fase1"))
import descargar as d

DATOS = bytes(range(256)) * 4000
VISTOS = []

class Servidor(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        rango = self.headers.get("Range")
        VISTOS.append(rango)
        ini = int(rango[6:-1]) if rango else 0
        cuerpo = DATOS[ini:]
        self.send_response(206 if rango else 200)
        self.send_header("Content-Length", str(len(cuerpo)))
        self.end_headers()
        # La primera petición se corta a la mitad, como en un corte de red.
        self.wfile.write(cuerpo[: len(cuerpo) // 2] if len(VISTOS) == 1 and self.path == "/corte" else cuerpo)
    def log_message(self, *a): pass

class Pruebas(unittest.TestCase):
    def setUp(self):
        VISTOS.clear()
        self.s = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Servidor)
        threading.Thread(target=self.s.serve_forever, daemon=True).start()
        self.t = tempfile.TemporaryDirectory()
        self.raiz = Path(self.t.name)
    def tearDown(self):
        self.s.shutdown(); self.s.server_close(); self.t.cleanup()
    def entrada(self, ruta="/ok", sha=None, destino="m/a.bin"):
        return dict(nombre="a", url=f"http://127.0.0.1:{self.s.server_port}{ruta}", destino=destino,
                    bytes=len(DATOS), sha256=sha or hashlib.sha256(DATOS).hexdigest())
    def test_reanuda_tras_corte(self):
        d.descargar(self.entrada("/corte"), self.raiz, espera=0)
        self.assertEqual((self.raiz / "m/a.bin").read_bytes(), DATOS)
        self.assertIsNotNone(VISTOS[1], "la segunda petición debe usar Range")
        self.assertFalse((self.raiz / "m/a.bin.parcial").exists())
    def test_reanuda_parcial_previo(self):
        (self.raiz / "m").mkdir(); (self.raiz / "m/a.bin.parcial").write_bytes(DATOS[:5000])
        d.descargar(self.entrada(), self.raiz, espera=0)
        self.assertEqual(VISTOS, ["bytes=5000-"])
    def test_no_repite(self):
        d.descargar(self.entrada(), self.raiz, espera=0)
        self.assertEqual(d.descargar(self.entrada(), self.raiz), "ya estaba")
        self.assertEqual(len(VISTOS), 1)
    def test_hash_malo_no_deja_archivo(self):
        with self.assertRaises(d.ErrorDescarga):
            d.descargar(self.entrada(sha="0" * 64), self.raiz, espera=0)
        self.assertEqual([p for p in self.raiz.rglob("*") if p.is_file()], [])
    def test_ruta_fuera(self):
        with self.assertRaises(d.ErrorDescarga):
            d.descargar(self.entrada(destino="../x"), self.raiz)

if __name__ == "__main__":
    unittest.main()
