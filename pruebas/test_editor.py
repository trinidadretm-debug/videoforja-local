"""Línea de tiempo: imagen, sonido, tramos, copias ligeras, autoguardado y recuperación."""
import array, asyncio, base64, os, subprocess, sys, tempfile, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent)); sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from cliente import Servicio
from videos_de_prueba import crear, ff, medir
from pydantic import ValidationError
from servicio.bd import BaseDatos
from servicio.editor import almacen as A, render as R
from servicio.editor.documento import Documento
from servicio.medios.sondear import sondear
from servicio.medios.verificar import BIN
from servicio.rutas import Datos
from servicio.union import ffmpeg as F
PISTAS = [dict(id=1, tipo="texto"), dict(id=2, tipo="video"), dict(id=3, tipo="video"), dict(id=4, tipo="sonido"), dict(id=5, tipo="musica")]
TEXTO = dict(contenido="Hola")
def doc(clips, pistas=PISTAS, **k): return dict(ancho=320, alto=180, fps="24", pistas=pistas, clips=[dict(id=i + 1, **c) for i, c in enumerate(clips)]) | k
def crudo(f, *x): return subprocess.run([str(BIN / "ffmpeg.exe"), "-v", "error", "-i", str(f), *x], capture_output=True, check=True).stdout

class Base(unittest.TestCase):
    @classmethod
    def setUpClass(cls): cls.t = tempfile.TemporaryDirectory(ignore_cleanup_errors=True); cls.d = Path(cls.t.name) / "vídeos d'x"; cls.d.mkdir()
    @classmethod
    def tearDownClass(cls): cls.t.cleanup()
    def hacer(self, d, medios, titulos={}, formato="h264", resolucion="original", gpu=None, nombre="sale"):
        d = Documento.model_validate(d); m = R.Montaje(d, {i + 1: R.Fuente(str(f), sondear(Path(f), True)) for i, f in enumerate(medios) if i + 1 in d.medios()}, titulos, *R.medida_salida(d, resolucion))
        sale = self.d / f"{nombre}.parcial"; asyncio.run(R.renderizar(m, formato, gpu, self.d, 1, sale, F.Proceso(), lambda x: None)); r = F.comprobar(sale, m.plan, formato); self.assertTrue(r["correcto"], r); return sale
    def pixel(self, f, n, x, y, w=320):
        b = crudo(f, "-vf", f"select=eq(n\\,{n})", "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"); i = (y * w + x) * 3; return tuple(b[i:i + 3])
    def cerca(self, a, b, margen=6): self.assertTrue(all(abs(x - y) <= margen for x, y in zip(a, b)), (a, b))
    def liso(self, color, dur=3, w=320, h=180): f = self.d / f"{color}{w}{h}.mp4"; ff("-f", "lavfi", "-i", f"color={color}:s={w}x{h}:r=24:d={dur}", "-f", "lavfi", "-i", f"sine=1000:r=48000:d={dur}", "-vf", "scale=out_color_matrix=bt709", "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", f); return f
    def sincronia(self, f, esperados, fps=24):
        des, pit = medir(f, fps); self.assertEqual((len(des), len(pit)), (len(esperados),) * 2, (des, pit))
        for a, b, e in zip(des, pit, esperados): self.assertLess(abs(a - b), .06, (des, pit)); self.assertLess(abs(a - e), .05, (des, esperados))

class Montar(Base):
    def test_cortes_velocidad_y_tramos(self):
        a = crear(self.d / "a.mp4", 320, 180, "24", 3, 1); b = crear(self.d / "b.mkv", 640, 480, "30000/1001", 4, 2, ("libopus", 48000, 2)); c = crear(self.d / "c.avi", 320, 240, "15", 3, 1, ("libmp3lame", 22050, 1), ("mpeg4",))
        d = doc([dict(pista=3, inicio=0, dura=48, medio=1, desde=.5), dict(pista=3, inicio=48, dura=48, medio=2, velocidad=2), dict(pista=3, inicio=120, dura=72, medio=1, velocidad=.5, desde=.5), dict(pista=3, inicio=192, dura=48, medio=3, desde=.5)])
        s = self.hacer(d, [a, b, c]); self.sincronia(s, [.5, 3, 6, 8.5]); antes = R.POR_TRAMO
        try: R.tramos.__defaults__ = (1,); t = self.hacer(d, [a, b, c], nombre="tramos")
        finally: R.tramos.__defaults__ = (antes,)
        gris = lambda f: crudo(f, "-vf", "scale=32:18,format=gray", "-f", "rawvideo", "-"); x, y = gris(s), gris(t); self.assertEqual(len(x), len(y)); self.assertLess(max(abs(p - q) for p, q in zip(x, y)), 12)
    def test_muchos_cortes_del_mismo_video(self):
        a = self.d / "num.mp4"; ff("-f", "lavfi", "-i", "color=black:s=320x180:r=24:d=10,geq=lum='16+mod(N\\,200)':cb=128:cr=128", "-f", "lavfi", "-i", "sine=d=10", "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p", a)
        orden = [(i * 37) % 100 * 2 for i in range(100)]; s = self.hacer(doc([dict(pista=3, inicio=i * 2, dura=2, medio=1, desde=k / 24) for i, k in enumerate(orden)]), [a]); g = crudo(s, "-vf", "scale=1:1:flags=area:out_range=tv,format=yuv420p,extractplanes=y", "-f", "rawvideo", "-")
        self.assertEqual(len(g), 200); mal = [(i, g[i * 2 + j] - 16, k + j) for i, k in enumerate(orden) for j in (0, 1) if abs(g[i * 2 + j] - 16 - (k + j) % 200) > 1]; self.assertEqual(mal, [])
    def test_posicion_recorte_giro_y_color(self):
        r, az = self.liso("0xC04020"), self.liso("blue"); base = dict(pista=3, inicio=0, dura=24, medio=2); mitad = self.d / "mitad.mp4"; ff("-f", "lavfi", "-i", "color=white:s=320x180:r=24:d=2,drawbox=x=160:y=0:w=160:h=180:c=green:t=fill", mitad)
        s = self.hacer(doc([base, dict(pista=2, inicio=0, dura=24, medio=1, escala=.5, x=.25, y=-.25)]), [r, az]); self.cerca(self.pixel(s, 5, 240, 45), (192, 64, 32)); self.cerca(self.pixel(s, 5, 100, 45), (0, 0, 255)); self.cerca(self.pixel(s, 5, 240, 120), (0, 0, 255))
        s = self.hacer(doc([dict(pista=2, inicio=0, dura=24, medio=1, brillo=1.2, contraste=.5, saturacion=.5)]), [r]); v = [min(255, x * 1.2) * .5 + 63.75 for x in (192, 64, 32)]; g = .213 * v[0] + .715 * v[1] + .072 * v[2]; self.cerca(self.pixel(s, 5, 99, 99), [g + (x - g) * .5 for x in v])
        s = self.hacer(doc([base, dict(pista=2, inicio=0, dura=24, medio=1, opacidad=.5)]), [r, az]); self.cerca(self.pixel(s, 5, 99, 99), (96, 32, 143))
        s = self.hacer(doc([dict(pista=2, inicio=0, dura=24, medio=1, recorte=[.5, 0, 0, 0])]), [mitad]); self.cerca(self.pixel(s, 5, 90, 90), (0, 128, 0)); self.cerca(self.pixel(s, 5, 40, 90), (0, 0, 0))
        s = self.hacer(doc([dict(pista=2, inicio=0, dura=24, medio=1, giro=90, escala=.5)]), [mitad]); self.cerca(self.pixel(s, 5, 160, 30), (255, 255, 255)); self.cerca(self.pixel(s, 5, 160, 150), (0, 128, 0)); self.cerca(self.pixel(s, 5, 60, 90), (0, 0, 0))
        s = self.hacer(doc([dict(pista=2, inicio=0, dura=24, medio=1, giro=45, escala=.5)]), [r]); self.cerca(self.pixel(s, 5, 160, 90), (192, 64, 32)); self.cerca(self.pixel(s, 5, 85, 48), (0, 0, 0))
    def test_transiciones_y_fundidos(self):
        r, az = self.liso("red"), self.liso("blue"); f = lambda tr: self.hacer(doc([dict(pista=3, inicio=0, dura=48, medio=1), dict(pista=3, inicio=36, dura=48, medio=2, transicion=tr)]), [r, az], nombre=tr)
        s = f("cruzado"); self.cerca(self.pixel(s, 42, 99, 99), (127, 0, 127), 9); self.cerca(self.pixel(s, 20, 99, 99), (254, 0, 0)); self.cerca(self.pixel(s, 60, 99, 99), (0, 0, 254))
        s = f("negro"); self.cerca(self.pixel(s, 42, 99, 99), (0, 0, 0), 12); self.cerca(self.pixel(s, 39, 99, 99), (127, 0, 0), 14); self.cerca(self.pixel(s, 45, 99, 99), (0, 0, 127), 14)
        s = f("deslizar"); self.cerca(self.pixel(s, 42, 80, 99), (254, 0, 0)); self.cerca(self.pixel(s, 42, 240, 99), (0, 0, 254))
        s = self.hacer(doc([dict(pista=3, inicio=12, dura=48, medio=1, entra=24, sale=12)]), [r], nombre="fun"); self.cerca(self.pixel(s, 24, 99, 99), (127, 0, 0), 9); self.cerca(self.pixel(s, 54, 99, 99), (127, 0, 0), 9); self.cerca(self.pixel(s, 5, 99, 99), (0, 0, 0))
        p = array.array("f", crudo(s, "-ac", "1", "-ar", "48000", "-f", "f32le", "-")); pico = lambda t: max(map(abs, p[int(t * 48000) - 600:int(t * 48000) + 600])); self.assertLess(pico(.3), .001); self.assertAlmostEqual(pico(1) / pico(1.7), .5, delta=.05); self.assertAlmostEqual(pico(2.25) / pico(1.7), .5, delta=.05)
    def test_mezcla_volumenes_y_silencios(self):
        v = self.liso("gray"); mus = self.d / "m.mp3"; ff("-f", "lavfi", "-i", "sine=1000:r=44100:d=5", mus); musica = sondear(mus, True); self.assertIsNone(musica["video"])
        with self.assertRaises(Exception): sondear(mus)
        clips = [dict(pista=3, inicio=0, dura=48, medio=1, mudo=True), dict(pista=5, inicio=24, dura=48, medio=2, desde=1, volumen=.5)]
        def pico(s, t): p = array.array("f", crudo(s, "-ac", "1", "-ar", "48000", "-f", "f32le", "-")); return max(map(abs, p[int(t * 48000):int(t * 48000) + 4000]))
        s = self.hacer(doc(clips), [v, mus]); self.assertLess(pico(s, .5), .001); base = pico(s, 1.5); self.assertGreater(base, .05)
        s = self.hacer(doc(clips, [dict(p, volumen=2) if p["id"] == 5 else p for p in PISTAS]), [v, mus]); self.assertAlmostEqual(pico(s, 1.5) / base, 2, delta=.1)
        s = self.hacer(doc(clips, [dict(p, muda=True) if p["id"] == 5 else p for p in PISTAS]), [v, mus]); self.assertLess(pico(s, 1.5), .001)
        s = self.hacer(doc([dict(pista=5, inicio=0, dura=48, medio=2)]), [v, mus], resolucion="480"); self.assertEqual(sondear(s)["video"]["alto"], 480)
        s = self.hacer(doc([dict(pista=5, inicio=0, dura=48, medio=1, volumen=2), *[dict(pista=4, inicio=0, dura=48, medio=1, volumen=2)] * 6], [dict(p, volumen=2) for p in PISTAS]), [v]); self.assertLess(pico(s, 1), 1.05 * 2 ** .5)  # al pasar a un canal se suma raíz de 2
    def test_titulo_y_pistas_ocultas(self):
        v = self.liso("blue"); png = self.d / "t.png"; ff("-f", "lavfi", "-i", "color=red:s=100x40,format=rgba,colorchannelmixer=aa=1", "-frames:v", "1", png); d = doc([dict(pista=3, inicio=0, dura=48, medio=1), dict(pista=1, inicio=12, dura=24, texto=TEXTO, y=.25)])
        s = self.hacer(d, [v], {2: png}); self.cerca(self.pixel(s, 20, 160, 135), (254, 0, 0)); self.cerca(self.pixel(s, 5, 160, 135), (0, 0, 254)); self.cerca(self.pixel(s, 40, 160, 135), (0, 0, 254)); self.cerca(self.pixel(s, 20, 100, 135), (0, 0, 254))
        s = self.hacer(doc(d["clips"] and [{k: x for k, x in c.items() if k != "id"} for c in d["clips"]], [dict(p, oculta=p["id"] == 3) for p in PISTAS]), [v], {2: png}); self.cerca(self.pixel(s, 5, 160, 135), (0, 0, 0))
        for f, g in (("h265", F.codificadores().get("h265")), ("webm", None), ("h264", F.codificadores().get("h264"))): self.hacer(d, [v], {2: png}, formato=f, gpu=g, resolucion="720")
    def test_documentos_no_validos(self):
        bien = dict(pista=3, inicio=0, dura=5, medio=1)
        for c in (dict(bien, pista=9), dict(bien, dura=0), dict(bien, velocidad=9), dict(bien, recorte=[.5, 0, .5, 0]), dict(bien, pista=1), dict(bien, texto=TEXTO), dict(bien, otro=1), dict(bien, x=float("nan")), dict(bien, inicio=10**9)):
            with self.assertRaises(ValidationError, msg=c): Documento.model_validate(doc([c]))
        with self.assertRaises(ValidationError): Documento.model_validate(doc([], fps="0"))
        with self.assertRaises(ValidationError): Documento.model_validate(doc([dict(pista=1, inicio=0, dura=5, texto=dict(contenido="x", color="red;"))]))

class Versiones(unittest.TestCase):
    def test_guarda_las_diez_ultimas(self):
        t = tempfile.TemporaryDirectory(ignore_cleanup_errors=True); d = Datos(Path(t.name)); bd = BaseDatos(d.bd); p = A.Proyectos(bd, d); reloj = [1000.0]; vieja, A.time.time = A.time.time, lambda: reloj[0]
        try:
            hacer = lambda n: Documento.model_validate(doc([dict(pista=3, inicio=0, dura=n, medio=1)])); i = p.crear("x", hacer(1))
            for n in range(2, 6): p.guardar(i, hacer(n))
            self.assertEqual([v["duracion"] * 24 for v in p.versiones(i)], [5, 1])  # los cambios seguidos se juntan; el comienzo queda
            for n in range(6, 30): reloj[0] += 61; p.guardar(i, hacer(n))
            self.assertEqual([round(v["duracion"] * 24) for v in p.versiones(i)], list(range(29, 19, -1))); self.assertEqual(p.documento(i).total, 29)
        finally: A.time.time = vieja; bd.cerrar(); t.cleanup()

class ConServicio(unittest.TestCase):
    def setUp(self): self.t = tempfile.TemporaryDirectory(ignore_cleanup_errors=True); self.r = Path(self.t.name); self.d = self.r / "datos ñ"; self.d.mkdir(); self.s = Servicio(self.d).abrir()
    def tearDown(self): self.s.apagar(); self.t.cleanup()
    def ok(self, metodo, ruta, cuerpo=None): c, r = self.s.pedir(metodo, ruta, cuerpo); self.assertLess(c, 300, r); return r
    def anadir(self, *f): r = self.ok("POST", "/api/medios", dict(rutas=[str(x) for x in f], con_sonidos=True)); self.assertEqual(r["fallos"], []); return [m["id"] for m in r["medios"]]
    def test_proyecto_copias_y_recuperacion(self):
        a = crear(self.r / "a.mp4", 1280, 720, "30", 3, 1); m = self.r / "m.wav"; ff("-f", "lavfi", "-i", "sine=d=4", m); antes = [(x.read_bytes(), x.stat().st_mtime_ns) for x in (a, m)]; i, j = self.anadir(a, m)
        self.assertEqual(self.ok("POST", "/api/medios", dict(rutas=[str(m)]))["medios"], []); self.assertEqual(self.s.pedir("POST", "/api/union", dict(elementos=[dict(medio=j)]))[0], 400)
        d = doc([dict(pista=3, inicio=0, dura=48, medio=i), dict(pista=5, inicio=0, dura=48, medio=j)]); p = self.ok("POST", "/api/proyectos", dict(nombre="Mi película", doc=d))["id"]
        self.assertEqual({x["ligera"]["estado"] for x in self.ok("POST", "/api/medios/preparar", dict(medios=[i, j]))}, {"preparando"}); self.s.hasta(lambda: all(x["ligera"]["estado"] == "lista" for x in self.ok("POST", "/api/medios/preparar", dict(medios=[i, j]))))
        x = self.ok("POST", "/api/medios/preparar", dict(medios=[i]))[0]; self.assertEqual(self.s.pedir("GET", x["ligera"]["url"], Range="bytes=0-9")[0], 206); self.assertAlmostEqual(len(self.s.pedir("GET", f"/api/medios/{j}/onda")[1]), 200, delta=3); self.assertEqual(self.s.pedir("GET", f"/api/medios/{i}/tira")[1][:2], b"\xff\xd8")
        l = sondear(self.d / "ligeras" / f"{i}.mp4"); self.assertEqual((l["video"]["ancho"], l["video"]["fps"]), (960, "30")); self.assertAlmostEqual(l["duracion"], 3, delta=.05)
        d["clips"][0]["dura"] = 24; d["clips"][1]["dura"] = 72; self.ok("POST", f"/api/proyectos/{p}", dict(doc=d)); self.s.matar(); self.s.abrir()  # corte de luz justo después de editar
        g = self.ok("GET", f"/api/proyectos/{p}"); self.assertEqual([c["dura"] for c in g["doc"]["clips"]], [24, 72]); self.assertEqual(self.ok("GET", "/api/proyectos")[0]["duracion"], 3); self.assertEqual(len(self.ok("GET", f"/api/proyectos/{p}/versiones")), 2)
        e = self.ok("POST", f"/api/proyectos/{p}/exportar", dict(doc=d))["id"]; ver = lambda: next(x for x in self.ok("GET", "/api/estado")["exportaciones"] if x["id"] == e); r = self.s.hasta(lambda: ver()["estado"] in ("terminada", "error") and ver()); self.assertEqual((r["estado"], r["nombre"], r["resultado"]["fotogramas"]), ("terminada", "Mi-película.mp4", 72), r)
        self.assertEqual([f for f in (self.d / "temporal").iterdir() if f.name.startswith("union")], []); self.assertEqual([(x.read_bytes(), x.stat().st_mtime_ns) for x in (a, m)], antes)
        self.ok("POST", f"/api/proyectos/{p}/quitar"); self.assertEqual(self.ok("GET", "/api/proyectos"), []); self.assertEqual(self.s.pedir("GET", f"/api/proyectos/{p}")[0], 404); self.ok("POST", f"/api/proyectos/{p}/restaurar"); self.assertEqual(len(self.ok("GET", "/api/proyectos")), 1)
    def test_titulos_cancelar_y_errores(self):
        png = self.r / "t.png"; ff("-f", "lavfi", "-i", "color=red:s=64x32", "-frames:v", "1", png); b = base64.b64encode(png.read_bytes()).decode(); t = self.ok("POST", "/api/titulos", dict(png=b))["id"]; self.assertEqual(self.ok("POST", "/api/titulos", dict(png=b))["id"], t)
        for malo in ("%%", base64.b64encode(b"MZ" * 40).decode()): self.assertEqual(self.s.pedir("POST", "/api/titulos", dict(png=malo))[0], 400)
        d = doc([dict(pista=1, inicio=0, dura=24 * 120, texto=TEXTO)], ancho=1920, alto=1080); p = self.ok("POST", "/api/proyectos", dict(nombre="t", doc=d))["id"]; ruta = f"/api/proyectos/{p}/exportar"
        for x in (dict(doc=d), dict(doc=d, titulos={1: "../../x"}), dict(doc=doc([])), dict(doc=doc([dict(pista=3, inicio=0, dura=5, medio=77)]))): self.assertIn(self.s.pedir("POST", ruta, x)[0], (400, 404, 409))
        e = self.ok("POST", ruta, dict(doc=d, titulos={1: t}, formato="webm"))["id"]; self.s.hasta(lambda: (self.ok("GET", "/api/estado")["avance"] or {}).get("parte")); self.s.matar(); self.s.abrir(); ver = lambda: self.ok("GET", "/api/estado")["exportaciones"][0]["estado"]; self.assertEqual(ver(), "interrumpida"); self.assertEqual(list((self.d / "temporal").iterdir()), [])
        self.ok("POST", f"/api/exportaciones/{e}/reintentar"); self.s.hasta(lambda: (self.ok("GET", "/api/estado")["avance"] or {}).get("parte")); self.ok("POST", f"/api/exportaciones/{e}/cancelar"); self.s.hasta(lambda: ver() == "cancelada"); self.assertEqual([f.name for c in ("temporal", "exportados") for f in (self.d / c).iterdir()], [])
if __name__ == "__main__": unittest.main()
