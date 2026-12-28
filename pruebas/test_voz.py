"""Subtítulos, voz y mezcla. Las pruebas con Piper y Whisper usan los programas de verdad y se saltan si no están instalados."""
import array, asyncio, json, math, sys, tempfile, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent)); sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import psutil
from test_editor import Base, crudo, doc
from cliente import Servicio
from videos_de_prueba import crear, ff
from servicio.editor import mezcla as Z, render as R
from servicio.editor.documento import Documento
from servicio.errores import ErrorUsuario
from servicio.medios.sondear import sondear
from servicio.union import ffmpeg as F
from servicio.voz import estudio as E, subtitulos as S
from servicio.motores import instalador
LISTO = instalador.modelos_completos(instalador.leer_manifiesto(E.MANIFIESTO)) and E.PYTHON.is_file()
PISTAS = [dict(id=1, tipo="subtitulos"), dict(id=2, tipo="video"), dict(id=3, tipo="sonido", voz=True), dict(id=4, tipo="musica", baja=0.25)]

class Srt(unittest.TestCase):
    def setUp(self): self.t = tempfile.TemporaryDirectory(); self.d = Path(self.t.name) / "carpeta ñ"; self.d.mkdir()
    def tearDown(self): self.t.cleanup()
    def leer(self, b, n="a.srt"): f = self.d / n; f.write_bytes(b); return S.leer_srt(str(f))
    def test_ida_y_vuelta(self):
        x = [dict(desde=0.5, hasta=2.25, texto="¿Qué tal, señora?"), dict(desde=3661.001, hasta=3662.999, texto="Uno\nDos"), dict(desde=4000, hasta=4001, texto="1984")]; f = self.d / "sale.srt"; S.escribir_srt(str(f), x)
        self.assertEqual(S.leer_srt(str(f)), x); self.assertIn(b"01:01:01,001 --> 01:01:02,999\r\nUno\r\nDos\r\n", f.read_bytes())
        S.escribir_srt(str(f), [dict(desde=0, hasta=1, texto="palabra " * 20 + "\n\nfin")]); self.assertTrue(all(len(l) <= 42 for l in f.read_text("utf-8").split("\n"))); self.assertEqual(len(S.leer_srt(str(f))), 1); self.assertEqual([y.name for y in self.d.iterdir()], ["sale.srt"])
    def test_archivos_de_otros_programas(self):
        self.assertEqual(self.leer("1\n00:00:01,000 --> 00:00:02,000\nmañana\n".encode("cp1252"))[0]["texto"], "mañana"); self.assertEqual(self.leer("1\r\n00:00:01,000 --> 00:00:02,000\r\nmañana\r\n".encode("utf-16"))[0]["texto"], "mañana")
        r = self.leer("\ufeff7\n0:00:05.5 --> 0:00:06.25 X1:0\n<i>Hola</i> {\\an8}<font color=\"#fff\">mundo</font> 3 < 5\n8\n00:01,0 --> 00:02,0\nantes\n\n9\n00:00:09,000 --> 00:00:08,000\nal revés\n\n10\n00:00:09,000 --> 00:00:10,000\n\n".encode()); self.assertEqual(r, [dict(desde=1, hasta=2, texto="antes"), dict(desde=5.5, hasta=6.25, texto="Hola mundo 3 < 5")])
    def test_archivos_malos(self):
        for b in (b"", b"MZ\0\0" * 50, b"solo texto"): self.assertRaises(ErrorUsuario, self.leer, b)
        for r in ("a.srt", r"\\servidor\x\a.srt", str(self.d / "a.txt"), str(self.d / "no-existe.srt")): self.assertRaises(ErrorUsuario, S.leer_srt, r)
        for r in (str(self.d / "x.exe"), str(self.d / "otra" / "a.srt"), "a.srt"): self.assertRaises(ErrorUsuario, S.escribir_srt, r, [dict(desde=0, hasta=1, texto="x")])
    def test_cortar(self):
        p = lambda t, desde=0, paso=.3: [(desde + i * paso, desde + (i + 1) * paso, " " + w) for i, w in enumerate(t.split())]
        a = S.cortar(p("Hola a todos, buenos días. Hoy hablamos del mar.") + p("Tras la pausa, seguimos.", 5)); self.assertEqual([x["texto"] for x in a], ["Hola a todos, buenos días.", "Hoy hablamos del mar.", "Tras la pausa, seguimos."]); self.assertAlmostEqual(a[2]["desde"], 5)
        largo = p("esto no tiene ni un punto y sigue " * 12); b = S.cortar(largo); self.assertEqual(" ".join(x["texto"] for x in b).split(), "".join(w[2] for w in largo).split()); self.assertTrue(all(len(x["texto"]) <= 84 and x["hasta"] - x["desde"] <= 6.3 for x in b)); self.assertTrue(all(x["hasta"] <= y["desde"] for x, y in zip(b, b[1:]))); self.assertTrue(all(len(x["texto"]) <= 42 for x in S.cortar(largo, 42)))
        self.assertEqual(S.cortar([]), []); self.assertEqual(len(S.cortar([(0, 9, "x" * 200)])), 1)

class Mezcla(Base):
    def test_la_musica_baja_con_la_voz(self):
        voz, mus = self.d / "voz.wav", self.d / "mus.wav"; ff("-f", "lavfi", "-i", "sine=1500:r=48000:d=2,volume='if(between(t,.5,1.5),4,0)':eval=frame", voz); ff("-f", "lavfi", "-i", "sine=200:r=48000:d=8,volume=2", mus)
        base = dict(pistas=PISTAS); c = [dict(pista=3, inicio=48, dura=48, medio=1), dict(pista=4, inicio=0, dura=96, medio=2), dict(pista=4, inicio=96, dura=72, medio=2)]
        def grave(d, n="m"): s = array.array("f", crudo(self.hacer(d, [voz, mus], nombre=n), "-af", "lowpass=f=400,lowpass=f=400,lowpass=f=400", "-ac", "1", "-ar", "8000", "-f", "f32le", "-")); return lambda t: max(abs(x) for x in s[int((t - .05) * 8000):int((t + .05) * 8000)])
        a, b = grave(doc(c, **base)), grave(doc(c, pistas=[p | dict(baja=1) for p in PISTAS]), "n"); r = lambda t: a(t) / b(t)
        for t, e in ((.5, 1), (2.1, 1), (2.6, .25), (3, .25), (3.4, .25), (3.8, 1 - .75 * .5), (4.3, 1), (6, 1)): self.assertAlmostEqual(r(t), e, delta=.09, msg=(t, r(t)))  # habla de 2,5 a 3,5 s
        for cambio in (dict(mudo=True), dict(volumen=0)): self.assertAlmostEqual(grave(doc([c[0] | cambio, *c[1:]], **base), "q")(3) / b(3), 1, delta=.03)
        d = Documento.model_validate(doc(c, **base)); m = R.Montaje(d, {i: R.Fuente(str(f), sondear(f, True)) for i, f in ((1, voz), (2, mus))}, {}, 320, 180); entero = asyncio.run(R.mezclar(m, self.d, "e", F.Proceso(), lambda x: None)).read_bytes()
        viejo = R.tramos; R.tramos = lambda cl, t: [(0, 61), (61, 100), (100, t)]
        try: partes = asyncio.run(R.mezclar(m, self.d, "p", F.Proceso(), lambda x: None)).read_bytes()
        finally: R.tramos = viejo
        x, y = array.array("f", entero), array.array("f", partes); self.assertEqual(len(x), len(y)); self.assertLess(max(abs(p - q) for p, q in zip(x[::7], y[::7])), .01)  # los empalmes no se oyen
    def test_curva_y_tramos(self):
        self.assertEqual(Z.juntar([(5, 6), (1, 2), (2.5, 3)]), [(1, 3), (5, 6)]); self.assertEqual(Z.con_voz(bytes(100)), []); self.assertEqual(Z.con_voz(bytes([200] * 50 + [10] * 50 + [200] * 50)), [(0, 1), (2, 3)])
        c = array.array("f", Z.curva([(1, 2)], .2, 0, 4))[::2]; v = lambda t: c[round(t * Z.RITMO)]
        for t, e in ((.7, 1), (.875, .6), (1, .2), (1.9, .2), (2.3, .6), (2.7, 1)): self.assertAlmostEqual(v(t), e, places=2)
    def test_documentos(self):
        t = dict(contenido="x"); Documento.model_validate(doc([dict(pista=1, inicio=0, dura=5, texto=t)], pistas=PISTAS)); Documento.model_validate(doc([]))
        for malo in ([dict(pista=1, inicio=0, dura=5, medio=1)], [dict(pista=3, inicio=0, dura=5, texto=t)]): self.assertRaises(ValueError, Documento.model_validate, doc(malo, pistas=PISTAS))

@unittest.skipUnless(LISTO, "Piper y Whisper no están instalados")
class DeVerdad(unittest.TestCase):
    def setUp(self): self.t = tempfile.TemporaryDirectory(ignore_cleanup_errors=True); self.d = Path(self.t.name) / "datos ñ"; self.d.mkdir(); self.s = Servicio(self.d).abrir()
    def tearDown(self): self.s.apagar(); self.t.cleanup()
    def ok(self, metodo, ruta, cuerpo=None): c, r = self.s.pedir(metodo, ruta, cuerpo); self.assertLess(c, 300, r); return r
    def decir(self, texto, voz="davefx", v=1): return self.ok("POST", "/api/voz", dict(texto=texto, voz=voz, velocidad=v))
    def ver(self): return self.ok("GET", "/api/estado")["transcripcion"]
    def acabar(self, limite=150): return self.s.hasta(lambda: self.ver()["estado"] != "en_marcha" and self.ver(), limite)
    def test_voces(self):
        for v in ("davefx", "ald", "sharvard-m", "sharvard-h"):
            m = self.decir("Hola. ¿Vienes mañana?", v); self.assertEqual((m["tipo"], m["disponible"]), ("sonido", True)); self.assertTrue(1 < m["duracion"] < 4, m); self.assertEqual(self.s.pedir("GET", m["url"])[1][:4], b"RIFF")
        self.assertEqual(self.decir("Hola. ¿Vienes mañana?")["id"], self.decir("Hola.  ¿Vienes mañana?")["id"]); a, b = self.decir("Hola. ¿Vienes mañana?")["duracion"], self.decir("Hola. ¿Vienes mañana?", v=2)["duracion"]; self.assertLess(b, a * .75)
        self.decir('-f C:\\x.wav "; [[ h ]] & del * \n--cuda'); self.assertEqual(sorted(x.suffix for x in (self.d / "voces").iterdir()), [".wav"] * 6); self.assertEqual(list((self.d / "temporal").iterdir()), [])
        for c in (dict(texto="...", voz="davefx"), dict(texto="hola", voz="../x"), dict(texto="hola", voz="ald", velocidad=9)): self.assertGreaterEqual(self.s.pedir("POST", "/api/voz", c)[0], 400)
        self.ok("GET", "/api/voz"); self.s.matar(); self.s.abrir(); self.assertTrue(self.decir("Hola. ¿Vienes mañana?")["disponible"])
    def test_subtitulos_en_su_sitio_y_marca_de_ia(self):
        a = self.decir("El faro ilumina la costa mientras las olas rompen contra las rocas."); b = self.decir("Mañana volveremos al puerto.", "ald"); f = lambda m: round(m["duracion"] * 24)
        d = doc([dict(pista=3, inicio=48, dura=f(a), medio=a["id"]), dict(pista=3, inicio=240, dura=f(b), medio=b["id"])], pistas=PISTAS); r = self.ok("POST", "/api/subtitulos", dict(doc=d, pistas=[3], idioma="es")); self.assertEqual(r["estado"], "en_marcha"); self.assertEqual(self.s.pedir("POST", "/api/subtitulos", dict(doc=d, pistas=[3]))[0], 409)
        x = self.acabar(); self.assertEqual(x["estado"], "terminada", x); q = self.ok("GET", f"/api/subtitulos/{x['id']}")["subtitulos"]; t = " ".join(y["texto"] for y in q).lower(); self.assertIn("ilumina la costa", t); self.assertIn("volveremos al puerto", t)
        self.assertAlmostEqual(q[0]["desde"], 2, delta=.4); self.assertAlmostEqual(next(y for y in q if "añana" in y["texto"])["desde"], 10, delta=.4)
        self.s.matar(); self.s.abrir(); self.assertEqual(self.ok("POST", "/api/subtitulos", dict(doc=d, pistas=[3], idioma="es"))["estado"], "terminada")  # tras un corte no se repite
        p = self.ok("POST", "/api/proyectos", dict(nombre="v", doc=d))["id"]; self.ok("POST", f"/api/proyectos/{p}/exportar", dict(doc=d)); e = self.s.hasta(lambda: (y := self.ok("GET", "/api/estado")["exportaciones"][0])["estado"] in ("terminada", "error") and y); self.assertTrue(e["resultado"]["ia"], e)
        self.assertEqual(self.s.pedir("POST", "/api/subtitulos", dict(doc=d, pistas=[4]))[0], 400); self.assertEqual(self.s.pedir("GET", "/api/subtitulos/..%2f..%2fx")[0], 404)
    def test_cancelar_y_corte(self):
        a = self.decir("El pueblo despertó despacio aquella mañana. " * 6); d = doc([dict(pista=3, inicio=0, dura=round(a["duracion"] * 24), medio=a["id"])], pistas=PISTAS); pedir = lambda: self.ok("POST", "/api/subtitulos", dict(doc=d, pistas=[3], idioma="es"))
        hijos = lambda: [p for p in psutil.process_iter(["cmdline"]) if any(str(self.d) in x for x in p.info["cmdline"] or [])]; oyendo = lambda: self.ver()["etapa"] == "Cargando el modelo de voz"
        pedir(); self.s.hasta(oyendo); self.ok("POST", "/api/subtitulos/cancelar"); self.assertEqual(self.ver()["estado"], "cancelada"); self.assertEqual(list((self.d / "temporal").iterdir()), []); self.assertEqual(self.s.pedir("POST", "/api/subtitulos/cancelar")[0], 409)
        pedir(); self.s.hasta(oyendo); self.s.matar(); self.s.hasta(lambda: not hijos()); self.s.abrir(); self.assertIsNone(self.ver()); self.assertEqual(list((self.d / "temporal").iterdir()), []); self.assertEqual(list((self.d / "subtitulos").iterdir()), [])
        mudo = self.d.parent / "ruido.wav"; ff("-f", "lavfi", "-i", "anoisesrc=d=6:c=pink:a=.2:r=48000", mudo); m = self.ok("POST", "/api/medios", dict(rutas=[str(mudo)], con_sonidos=True))["medios"][0]["id"]
        self.ok("POST", "/api/subtitulos", dict(doc=doc([dict(pista=3, inicio=0, dura=144, medio=m)], pistas=PISTAS), pistas=[3], idioma="es")); x = self.acabar(); self.assertEqual((x["estado"], x["error"]["causa"]), ("error", "No se oye a nadie hablar."), x)
if __name__ == "__main__": unittest.main()
