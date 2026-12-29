"""Usar modelos que la persona ya tiene, sin descargarlos ni tocar los originales."""
import asyncio, hashlib, os, sys, tempfile, unittest
from pathlib import Path
from unittest import mock
sys.path[:0] = [str(Path(__file__).resolve().parent), str(Path(__file__).resolve().parent.parent)]
from cliente import Servicio
from servicio.errores import ErrorUsuario
from servicio.motores import aprovechar as ap

A, B, C = b"a" * 1200000, b"b" * 1200000, b"c" * 5000
def ficha(nombre, datos, url=None): return dict(nombre=nombre, destino=f"modelos/{nombre}", url=f"https://x/{url or nombre}", bytes=len(datos), sha256=hashlib.sha256(datos).hexdigest())
TODO = [ficha("a.bin", A, "original.bin"), ficha("b.bin", B), ficha("c.json", C)]

class Aprovechar(unittest.TestCase):
    def setUp(self):
        self.t = tempfile.TemporaryDirectory(); d = Path(self.t.name); self.raiz, self.mia = d / "raíz", d / "mis modelos ñ"
        self.raiz.mkdir(); (self.mia / "sub").mkdir(parents=True); self.avisos = []
    def tearDown(self): self.t.cleanup()
    def buscar(self): return asyncio.run(ap.aprovechar(TODO, self.mia, self.raiz, lambda *x: self.avisos.append(x)))
    def hay(self): return sorted(f.name for f in (self.raiz / "modelos").iterdir()) if (self.raiz / "modelos").exists() else []
    def test_reconoce_por_contenido(self):
        f = self.mia / "sub" / "otro nombre.x"; f.write_bytes(A); (self.mia / "c.json").write_bytes(C); (self.raiz / "modelos").mkdir(); (self.raiz / "modelos" / "a.bin.parcial").write_bytes(b"a")
        r = self.buscar(); self.assertEqual((sorted(r["encontrados"]), r["faltan"], r["distintos"]), (["a.bin", "c.json"], ["b.bin"], []))
        self.assertEqual(self.hay(), ["a.bin", "a.bin.sha256", "c.json", "c.json.sha256"]); self.assertTrue(os.path.samefile(f, self.raiz / "modelos" / "a.bin"))  # mismo disco: sin duplicar
        f.unlink(); self.assertEqual((self.raiz / "modelos" / "a.bin").read_bytes(), A)
        self.assertEqual(self.buscar()["encontrados"], [])
    def test_mismo_tamano_o_nombre_pero_otro_contenido(self):
        (self.mia / "b.bin").write_bytes(b"z" * len(B)); (self.mia / "original.bin").write_bytes(b"corto"); (self.mia / "c.json").write_bytes(b"{}")
        r = self.buscar(); self.assertEqual((r["encontrados"], r["distintos"], self.hay()), ([], ["b.bin", "original.bin"], []))
    def test_otro_disco_copia_y_verifica(self):
        f = self.mia / "b.bin"; f.write_bytes(B)
        with mock.patch.object(ap.os, "link", side_effect=OSError): self.assertEqual(self.buscar()["encontrados"], ["b.bin"])
        n = self.raiz / "modelos" / "b.bin"; self.assertEqual(n.read_bytes(), B); self.assertFalse(os.path.samefile(f, n)); self.assertEqual(f.read_bytes(), B); self.assertEqual(self.hay(), ["b.bin", "b.bin.sha256"])
    def test_sin_espacio(self):
        (self.mia / "b.bin").write_bytes(B)
        with mock.patch.object(ap.os, "link", side_effect=OSError), mock.patch.object(ap.shutil, "disk_usage", return_value=mock.Mock(free=10)), self.assertRaisesRegex(ErrorUsuario, "espacio"): self.buscar()
        self.assertEqual(self.hay(), [])
    def test_detener(self):
        (self.mia / "b.bin").write_bytes(B)
        async def corre():
            t = asyncio.create_task(ap.aprovechar(TODO, self.mia, self.raiz, lambda *_: None)); await asyncio.sleep(0.2); t.cancel()
            with self.assertRaises(asyncio.CancelledError): await t
        leer = ap._Avance.leer
        def lento(av, *x): av.parar.wait(5); return leer(av, *x)
        with mock.patch.object(ap._Avance, "leer", lento): asyncio.run(corre())
        self.assertEqual(self.hay(), [])
    def test_carpetas_que_no_valen(self):
        f = self.mia / "x"; f.write_bytes(b"")
        for x in ("modelos", r"\\equipo\x", r"/\equipo\x", str(f), str(self.mia / "no"), "C:\\a\0b"):
            with self.assertRaises(ErrorUsuario, msg=x): ap.validar_carpeta(x)
    def test_por_la_api(self):
        (self.mia / "x.dat").write_bytes(b"1" * 1500000); s = Servicio(self.raiz).abrir(); ruta = "/api/motores/prueba/aprovechar"
        try:
            self.assertEqual(s.pedir("GET", "/api/motores")[1][0]["por_descargar"], 5500000)
            self.assertEqual(s.pedir("POST", ruta, dict(carpeta=str(self.mia)))[0], 422)
            self.assertEqual(s.pedir("POST", ruta, dict(acepta_licencias=True, carpeta="no"))[0], 400)
            self.assertEqual(s.pedir("POST", ruta, dict(acepta_licencias=True, carpeta=str(self.mia)))[0], 202)
            i = s.hasta(lambda: (x := s.pedir("GET", "/api/estado")[1]["instalacion"])["estado"] != "en_marcha" and x)
            self.assertEqual((i["estado"], i["que"], i["resumen"]["encontrados"]), ("terminada", "buscar", ["uno.bin"])); self.assertEqual(s.pedir("GET", "/api/motores")[1][0]["por_descargar"], 4000000)
            (self.raiz / "sin-instalar").touch(); (self.mia / "y").write_bytes(b"2" * 1500000); (self.mia / "z").write_bytes(b"3" * 2500000)
            s.pedir("POST", ruta, dict(acepta_licencias=True, carpeta=str(self.mia))); i = s.hasta(lambda: (x := s.pedir("GET", "/api/estado")[1]["instalacion"])["estado"] != "en_marcha" and x)
            self.assertEqual((i["estado"], i["que"], len(i["resumen"]["encontrados"])), ("terminada", "instalar", 2)); self.assertEqual(s.pedir("GET", "/api/motores")[1][0]["faltas"], [])  # con todo, sigue sola
        finally: s.apagar()
class Avisos(unittest.TestCase):
    """Con los modelos ya en su sitio, el aviso dice que solo faltan los programas."""
    def causa(self, modelos):
        from servicio.motores import con_comfy, instalador, kandinsky6 as k
        with tempfile.TemporaryDirectory() as d, mock.patch.object(instalador, "modelos_completos", return_value=modelos), mock.patch.object(con_comfy, "COMFY", Path(d)), mock.patch.object(con_comfy, "BASE_COMFY", Path(d)):
            return k.Kandinsky6(Path(d)).check_requirements(dict(marca="NVIDIA", gpu="x", vram_total_mib=8192))[-1]
    def test_faltan_solo_los_programas(self): f = self.causa(True); self.assertIn("Falta instalar ComfyUI", f["causa"]); self.assertTrue(f["instalar"])
    def test_faltan_los_modelos(self): self.assertIn("no está instalado", self.causa(False)["causa"])
if __name__ == "__main__": unittest.main()
