"""Unión de videos reales: sincronía, transiciones, copia sin recodificar y validación."""
import asyncio, json, os, subprocess, sys, tempfile, unittest
from fractions import Fraction
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent)); sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from videos_de_prueba import crear, ff, medir
from servicio.errores import ErrorUsuario
from servicio.medios.sondear import finales, sondear
from servicio.medios.verificar import BIN
from servicio.union import ffmpeg as F
from servicio.union.plan import Elemento, planear

class Base(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.t = tempfile.TemporaryDirectory(ignore_cleanup_errors=True); cls.d = Path(cls.t.name) / "vídeos d'prueba"; cls.d.mkdir()
    @classmethod
    def tearDownClass(cls): cls.t.cleanup()
    def el(self, ruta, transicion="corte", segundos=0.5, repite=False): return Elemento(str(ruta), sondear(Path(ruta)), transicion, segundos, repite)
    def unir(self, els, formato="h264", resolucion="original", quitar=False, gpu=None, nombre="salida"):
        p = planear(els, formato, resolucion, quitar); sale = self.d / f"{nombre}.parcial"
        asyncio.run(F.Proceso().correr(F.orden(els, p, formato, gpu, self.d, 1, sale), p.duracion, lambda x: None))
        r = F.comprobar(sale, p, formato); self.assertTrue(r["correcto"], r)
        if formato != "webm": self.assertTrue(sondear(sale)["copiable"], sondear(sale))  # lo exportado se puede volver a unir sin recodificar
        return p, r, sale
    def sincronia(self, sale, fps, esperados, margen=0.06):
        des, pit = medir(sale, float(fps)); self.assertEqual((len(des), len(pit)), (len(esperados),) * 2, (des, pit))
        for d, s, e in zip(des, pit, esperados):
            self.assertLess(abs(d - s), 0.1, (des, pit)); self.assertLess(abs(d - e), margen, (des, esperados))
        return max(abs(d - s) for d, s in zip(des, pit))

class Colores(Base):
    def test_las_tres_etiquetas_y_hd_sin_matriz(self):
        """Sin las tres, los navegadores muestran otros colores; y un HD sin etiqueta se lee como lo hacen los reproductores."""
        def rojo(f): return subprocess.run([str(BIN / "ffmpeg.exe"), "-v", "error", "-i", str(f), "-vf", "scale=in_color_matrix=bt709,format=rgb24,crop=2:2", "-frames:v", "1", "-f", "rawvideo", "-"], capture_output=True).stdout[:3]
        hd, sd = self.d / "hd.mp4", self.d / "sd.mp4"
        ff("-f", "lavfi", "-i", "color=red:s=1280x720:r=24:d=1", "-vf", "scale=out_color_matrix=bt709,format=yuv420p,setparams=colorspace=unknown", hd)
        ff("-f", "lavfi", "-i", "color=red:s=640x360:r=24:d=1", "-vf", "scale=out_color_matrix=bt601,format=yuv420p,setparams=colorspace=unknown", sd)
        for f in (hd, sd):
            for formato in ("h264", "h265", "webm"):
                _, _, sale = self.unir([self.el(f)] * 2, formato, "480"); r, g, b = rojo(sale); self.assertTrue(r > 247 and g < 8 and b < 8, (f.name, formato, r, g, b))
                q = json.loads(subprocess.run([str(BIN / "ffprobe.exe"), "-v", "error", "-select_streams", "v", "-show_entries", "stream=color_space,color_transfer,color_primaries,color_range", "-of", "json", str(sale)], capture_output=True).stdout)["streams"][0]
                self.assertEqual(q, dict(color_range="tv", color_space="bt709", color_transfer="bt709", color_primaries="bt709"), formato)

class Distintos(Base):
    def test_resolucion_fps_y_audio_distintos(self):
        a = crear(self.d / "a.mp4"); b = crear(self.d / "b.mkv", 1280, 720, "30000/1001", 4, 2, ("libopus", 48000, 2), ("libx265", "-x265-params", "log-level=error"))
        c = crear(self.d / "c.avi", 480, 640, "15", 3, 1, ("libmp3lame", 22050, 1), ("mpeg4",)); m = crear(self.d / "m.webm", 320, 240, "25", 2, 1, None, ("libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8"))
        antes = [x.read_bytes() for x in (a, b, c, m)]
        p, r, s = self.unir([self.el(x) for x in (a, b, m, c)], nombre="mezcla")
        self.assertFalse(p.copia); self.assertEqual((r["ancho"], r["alto"], p.fps), (640, 360, Fraction(30000, 1001))); self.assertAlmostEqual(r["duracion"], 12, delta=0.15)
        des, pit = medir(s, float(p.fps)); self.assertEqual((len(des), len(pit)), (4, 3)); des.pop(2)  # el que no tenía sonido
        for d, x, e in zip(des, pit, (1, 5, 10)): self.assertLess(abs(d - x), 0.1); self.assertLess(abs(d - e), 0.1)
        self.assertEqual([x.read_bytes() for x in (a, b, c, m)], antes)
    def test_sin_desfase_acumulado_en_muchos_clips(self):
        a = crear(self.d / "l1.mp4", 320, 180, "24000/1001", 1.1, .5); b = crear(self.d / "l2.mp4", 320, 180, "30", 1.03, .5, ("aac", 48000, 2))
        els = [self.el(x) for x in (a, b)] * 20; p, r, s = self.unir(els, nombre="largo")
        t = 0; esperados = []
        for n in p.cuadros: esperados.append(t + .5); t += float(n / p.fps)
        self.sincronia(s, p.fps, esperados)
    def test_ritmo_variable_giro_y_audio_desplazado(self):
        base = crear(self.d / "v0.mp4", 640, 360, "30"); var = self.d / "variable.mp4"
        ff("-i", base, "-vf", "select='not(mod(n,3))+lt(n,20)'", "-fps_mode", "vfr", "-c:a", "copy", var); giro = self.d / "giro.mp4"; ff("-display_rotation", "90", "-i", base, "-c", "copy", giro)
        tarde = self.d / "tarde.mkv"; ff("-i", base, "-itsoffset", "0.5", "-i", base, "-map", "0:v", "-map", "1:a", "-c", "copy", tarde)
        x = sondear(giro); self.assertEqual((x["video"]["ancho"], x["video"]["alto"]), (360, 640)); self.assertFalse(x["copiable"]); self.assertFalse(sondear(var)["copiable"])
        p, r, s = self.unir([self.el(var), self.el(giro), self.el(base)], nombre="raros"); self.sincronia(s, p.fps, [1, 4, 7])
        p, r, s = self.unir([self.el(tarde)], nombre="tarde2"); des, pit = medir(s, 30); self.assertAlmostEqual(pit[0] - des[0], 0.5, delta=0.06)

    def test_hdr_y_entrelazado(self):
        base = crear(self.d / "sdr.mp4", 640, 360, "25"); hdr = self.d / "hdr.mkv"; ent = self.d / "ent.mp4"
        ff("-i", base, "-vf", "zscale=tin=bt709:min=bt709:pin=bt709:rin=tv:t=smpte2084:m=bt2020nc:p=bt2020:r=tv:npl=100,format=yuv420p10le", "-c:v", "libx265", "-x265-params", "log-level=error:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc", "-c:a", "copy", hdr)
        ff("-f", "lavfi", "-i", "testsrc2=s=640x360:r=50:d=3", "-i", base, "-map", "0:v", "-map", "1:a", "-vf", "interlace,format=yuv420p", "-c:v", "libx264", "-flags", "+ildct+ilme", "-c:a", "copy", ent)
        self.assertTrue(sondear(hdr)["video"]["hdr"]); self.assertTrue(sondear(ent)["video"]["entrelazado"])
        p, r, s = self.unir([self.el(base), self.el(hdr)], nombre="hdr2"); self.sincronia(s, 25, [1, 4]); p, r, s = self.unir([self.el(base), self.el(ent)], nombre="ent2"); self.assertEqual(r["fotogramas"], 150); self.assertEqual(sondear(s)["video"]["entrelazado"], False)

class Transiciones(Base):
    def test_todas_y_mezcladas_con_cortes(self):
        a = crear(self.d / "a.mp4", 320, 180, "24", 3, 1.5); els = [self.el(a, t, .5) for t in ("cruzado", "corte", "negro", "deslizar", "corte")]
        p, r, s = self.unir(els); self.assertEqual(p.cruces, [12, 0, 12, 12]); self.assertAlmostEqual(r["duracion"], 13.5, delta=0.05)
        self.sincronia(s, 24, [1.5, 4, 7, 9.5, 12])
    def test_fundido_a_negro_pasa_por_negro_y_silencio(self):
        a = self.d / "gris.mp4"; ff("-f", "lavfi", "-i", "color=white:s=320x180:r=24:d=3", "-f", "lavfi", "-i", "sine=1000:d=3", "-t", "3", a)
        _, _, s = self.unir([self.el(a, "negro", 1), self.el(a)], nombre="negro")
        def y(t): return max(subprocess.run([str(BIN / "ffmpeg.exe"), "-v", "error", "-ss", str(t), "-i", str(s), "-frames:v", "1", "-vf", "scale=1:1:flags=area,format=gray", "-f", "rawvideo", "-"], capture_output=True).stdout)
        self.assertGreater(y(1.8), 200); self.assertLess(y(2.5), 40); self.assertGreater(y(3.2), 200)
        import array
        pcm = array.array("h", subprocess.run([str(BIN / "ffmpeg.exe"), "-v", "error", "-i", str(s), "-ac", "1", "-ar", "8000", "-f", "s16le", "-"], capture_output=True).stdout); pico = lambda t: max(map(abs, pcm[int(t * 8000) - 80:int(t * 8000) + 80]))
        self.assertLess(pico(2.5), pico(1.5) / 8)
    def test_no_gasta_mas_de_lo_que_dura(self):
        a = crear(self.d / "corto.mp4", 320, 180, "24", 0.5, .1); els = [self.el(a, "cruzado", 3)] * 3; p, r, _ = self.unir(els, nombre="cortos")
        self.assertTrue(all(0 < c < 6 for c in p.cruces)); self.assertGreater(p.total, 0)

class Copia(Base):
    def test_iguales_se_copian_sin_recodificar(self):
        a, b = (crear(self.d / f"{n}.mp4", en=e) for n, e in (("i1", 1), ("i2", 2))); p, r, s = self.unir([self.el(x) for x in (a, b, a)], nombre="copia")
        q, _, l = self.unir([self.el(a)] * 30, nombre="copia30"); self.assertTrue(q.copia); self.assertLess(self.sincronia(l, 24, [1 + 3 * i for i in range(30)]), 0.03)
        self.assertTrue(p.copia, p.motivos); self.sincronia(s, 24, [1, 5, 7])
        self.assertEqual(finales(s)[0]["paquetes"], 72 * 3)
        crudo = lambda f, *x: subprocess.run([str(BIN / "ffmpeg.exe"), "-v", "error", *x, "-i", str(f), "-map", "0:v", "-f", "framemd5", "-"], capture_output=True, text=True).stdout
        sumas = lambda t: [l.split(",")[-1] for l in t.splitlines() if not l.startswith("#")]
        self.assertEqual(sumas(crudo(s)), sumas(crudo(a)) + sumas(crudo(b)) + sumas(crudo(a)))
    def test_cuando_no_se_puede_copiar(self):
        a = crear(self.d / "x.mp4"); otro = crear(self.d / "y.mp4", video=("libx264", "-bf", "0", "-refs", "1")); mudo = crear(self.d / "z.mp4", audio=None)
        for els, f, r in (([a, otro], "h264", "original"), ([a, a], "webm", "original"), ([a, a], "h265", "original"), ([a, a], "h264", "720")):
            p = planear([self.el(x) for x in els], f, r, False); self.assertFalse(p.copia); self.assertTrue(p.motivos)
        p, r, s = self.unir([self.el(a), self.el(mudo), self.el(a)], nombre="mudo"); self.assertEqual(len(medir(s, 24)[1]), 2); self.assertEqual(len(medir(s, 24)[0]), 3)
        self.assertFalse(planear([self.el(a, "cruzado"), self.el(a)], "h264", "original", False).copia); self.assertTrue(planear([self.el(a)], "h264", "original", False).copia)
    def test_quitar_el_fotograma_repetido(self):
        a = crear(self.d / "r.mp4"); els = [self.el(a), self.el(a, repite=True)]
        self.assertTrue(planear(els, "h264", "original", False).copia); p, r, s = self.unir(els, quitar=True, nombre="rep"); self.assertEqual(r["fotogramas"], 143); self.sincronia(s, 24, [1, 4 - 1 / 24])

class Salidas(Base):
    def test_formatos_resoluciones_y_marca_de_ia(self):
        a = crear(self.d / "a.mp4", 432, 768, "24", 1, .5, salida=("-metadata", "location=+40.0-003.0/", "-metadata", "title=privado")); els = [self.el(a)]; els[0].sonda["ia"] = True
        gpu = F.codificadores()
        for f, r, wh in (("h264", "480", (480, 854)), ("h265", "720", (720, 1280)), ("webm", "480", (480, 854)), ("h264", "1080", (1080, 1920))):
            for g in {None, gpu.get(f)}:
                p, i, s = self.unir(els, f, r, gpu=g, nombre=f"f-{f}-{r}-{g}"); self.assertEqual((i["ancho"], i["alto"]), wh); self.assertTrue(i["ia"])
                d = json.loads(subprocess.run([str(BIN / "ffprobe.exe"), "-v", "error", "-show_format", "-of", "json", str(s)], capture_output=True, text=True).stdout)["format"]["tags"]
                self.assertIn("Generado con IA", str(d)); self.assertNotIn("privado", str(d)); self.assertNotIn("40.0", str(d))
    def test_60_videos_a_la_vez(self):
        a = crear(self.d / "n.mp4", 256, 144, "24", 0.5, .1); els = [self.el(a, "cruzado" if i % 2 else "corte", .1) for i in range(60)]
        p, r, _ = self.unir(els, nombre="sesenta"); self.assertEqual(r["fotogramas"], p.total)
        with self.assertRaises(ErrorUsuario): planear(els + els[:1], "h264", "original", False)
    def test_archivos_malos(self):
        roto = self.d / "roto.mp4"; bien = crear(self.d / "ok.mp4"); roto.write_bytes(bien.read_bytes()[:4000]); texto = self.d / "lista.mp4"; texto.write_text("#EXTM3U\nhttp://x/y.ts\n")
        concat = self.d / "c.mkv"; concat.write_text(f"ffconcat version 1.0\nfile '{bien}'\n"); solo = self.d / "solo.mp4"; ff("-f", "lavfi", "-i", "sine", "-t", "1", solo); vacio = self.d / "v.mov"; vacio.write_bytes(b"")
        for f in (roto, texto, concat, solo, vacio):
            with self.assertRaises(ErrorUsuario, msg=f): sondear(f)
if __name__ == "__main__": unittest.main()
