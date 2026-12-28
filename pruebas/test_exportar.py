"""Lista de unión y exportaciones con el servicio verdadero, incluidos los cierres forzados."""
import json, os, sys, tempfile, time, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent)); sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from cliente import Servicio
from videos_de_prueba import crear, ff
from servicio.bd import BaseDatos
from servicio.medios.sondear import sondear
from servicio.rutas import Datos
from servicio.union.almacen import Uniones

class Base(unittest.TestCase):
    def setUp(self):
        self.t = tempfile.TemporaryDirectory(ignore_cleanup_errors=True); self.r = Path(self.t.name); self.d = self.r / "datos ñ"; self.d.mkdir(); self.s = Servicio(self.d).abrir()
    def tearDown(self): self.s.apagar(); self.t.cleanup()
    def ok(self, metodo, ruta, cuerpo=None):
        c, r = self.s.pedir(metodo, ruta, cuerpo); self.assertLess(c, 300, r); return r
    def anadir(self, *rutas): r = self.ok("POST", "/api/medios", dict(rutas=[str(x) for x in rutas])); self.assertEqual(r["fallos"], []); return [m["id"] for m in r["medios"]]
    def union(self, ids, **k): return dict(elementos=[dict(medio=i) for i in ids], **k)
    def exportar(self, union, destino=None, **k): return self.s.pedir("POST", "/api/exportaciones", dict(union=union, destino=destino and str(destino), **k))
    def ver(self, id_): return next(e for e in self.ok("GET", "/api/estado")["exportaciones"] if e["id"] == id_)
    def esperar(self, id_, estado="terminada"):
        def f():
            e = self.ver(id_)
            if e["estado"] in ("terminada", "error", "cancelada", "interrumpida") and e["estado"] != estado: self.fail(e)
            return e["estado"] == estado and e
        return self.s.hasta(f, 60)
    def largo(self): f = self.r / "largo.mp4"; ff("-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=40", "-f", "lavfi", "-i", "sine=d=40", "-c:v", "libx264", "-preset", "ultrafast", f); return f

class Lista(Base):
    def test_une_con_un_clic_y_recuerda_la_lista(self):
        a, b = crear(self.r / "a.mp4"), crear(self.r / "b.mkv", 1280, 720, "30", 2, 1, None); antes = [(x.read_bytes(), x.stat().st_mtime_ns) for x in (a, b)]
        ids = self.anadir(a, b, a); self.assertEqual(ids[0], ids[2]); u = self.ok("POST", "/api/union", self.union(ids)); self.assertFalse(u["plan"]["sin_recodificar"]); self.assertEqual(len(u["medios"]), 2)
        self.s.matar(); self.s.abrir(); self.assertEqual([e["medio"] for e in self.ok("GET", "/api/union")["union"]["elementos"]], ids)
        c, e = self.exportar(self.union(ids)); self.assertEqual(c, 201); e = self.esperar(e["id"]); f = Path(e["destino"]); self.assertEqual(f.parent, self.d / "exportados")
        self.assertAlmostEqual(sondear(f)["duracion"], 8, delta=0.1); self.assertEqual([x.name for x in f.parent.iterdir()], [f.name]); self.assertEqual([(x.read_bytes(), x.stat().st_mtime_ns) for x in (a, b)], antes)
        self.assertEqual(self.s.pedir("GET", e["url"], token="ninguna", Range="bytes=0-9")[0], 206); self.assertEqual(self.s.pedir("GET", "/ver/inventada")[0], 404)
        self.assertEqual(self.s.pedir("GET", f"/api/medios/{ids[1]}/miniatura")[1][:2], b"\xff\xd8"); self.ok("POST", f"/api/exportaciones/{e['id']}/quitar"); self.assertTrue(f.exists())
        self.assertEqual(list((self.d / "temporal").glob("union-*")), [])
    def test_entradas_no_validas(self):
        malo = self.r / "x.mp4"; malo.write_text("no"); bueno = crear(self.r / "a.mp4")
        r = self.ok("POST", "/api/medios", dict(rutas=[str(malo), "a.mp4", r"\\equipo\x\a.mp4", r"/\equipo\x\a.mp4", str(self.r), str(bueno)])); self.assertEqual((len(r["medios"]), len(r["fallos"])), (1, 5)); i = r["medios"][0]["id"]
        self.assertEqual(self.s.pedir("POST", "/api/union", self.union([99]))[0], 404); self.assertEqual(self.exportar(self.union([]))[0], 400)
        (self.r / "ya.mp4").write_text("mío")
        for d, c in ((bueno, 400), (self.r / "ya.mp4", 409), ("a.mp4", 400), (r"\\equipo\x\a.mp4", 400), (r"\/equipo\x\a.mp4", 400), (self.r / "no hay" / "a.mp4", 400), (self.d / "videoforja.mp4", 400), (self.r / "CON.mp4", 400), (self.r / "a.mp4:x", 400)):
            self.assertEqual(self.exportar(self.union([i]), d)[0], c, d)
        self.assertEqual(self.exportar(self.union([i]), bueno, reemplazar=True)[0], 400); self.assertEqual((self.r / "ya.mp4").read_text(), "mío")
        c, e = self.exportar(self.union([i]), self.r / "ya.mp4", reemplazar=True); self.esperar(e["id"]); self.assertTrue(sondear(self.r / "ya.mp4")["copiable"])
        os.utime(bueno, (1, 1)); self.assertEqual(self.exportar(self.union([i]))[0], 409); u = self.ok("POST", "/api/union", self.union([i])); self.assertFalse(u["medios"][0]["disponible"]); self.assertIn("a.mp4", u["fallo"]["causa"])

class SinPisar(Base):
    def test_no_reemplaza_lo_que_aparece_despues(self):
        u = self.union(self.anadir(self.largo()), formato="webm"); d = self.r / "sale.webm"; _, e = self.exportar(u, d); self.s.hasta(lambda: (self.ok("GET", "/api/estado")["avance"] or {}).get("parte"))
        d.write_text("mío"); self.ok("POST", f"/api/exportaciones/{e['id']}/cancelar"); self.esperar(e["id"], "cancelada"); self.assertEqual(d.read_text(), "mío")
        i = self.anadir(crear(self.r / "a.mp4")); d2 = self.r / "b.mp4"; self.s.apagar(); bd = BaseDatos(Datos(self.d).bd)
        try: n = Uniones(bd, Datos(self.d)).crear(dict(elementos=[dict(medio=i[0], transicion="corte", segundos=0.5)], formato="h264", resolucion="original", quitar_repetidos=False, reemplazar=True), d2)["id"]
        finally: bd.cerrar()
        self.s.abrir(); self.assertEqual(self.ver(n)["estado"], "interrumpida"); d2.write_text("mío"); self.ok("POST", f"/api/exportaciones/{n}/reintentar"); r = self.esperar(n)
        self.assertEqual(d2.read_text(), "mío"); self.assertEqual(r["nombre"], "b-2.mp4"); self.assertIn("b-2.mp4", r["resultado"]["notas"][-1]); self.assertTrue(sondear(self.r / "b-2.mp4")["copiable"]); self.assertEqual(list(self.r.glob("*.parcial")), [])

class Cortes(Base):
    def test_un_archivo_en_uso_no_impide_abrir(self):
        self.s.apagar(); datos = Datos(self.d); bd = BaseDatos(datos.bd); u = Uniones(bd, datos)
        try:
            e = u.crear({}, self.r / "o.mp4"); u.poner(e["id"], "exportando")
            with u.parcial(e).open("wb"): u.recuperar()
            self.assertEqual(u.exportacion(e["id"])["estado"], "interrumpida")
        finally: bd.cerrar()
    def test_cierre_forzado_a_mitad(self):
        u = self.union(self.anadir(self.largo()), formato="webm"); destino = self.r / "sale.webm"; destino.write_text("anterior")
        _, e = self.exportar(u, destino, reemplazar=True); _, otra = self.exportar(u); parcial = self.r / f"sale.webm.{e['id']}.parcial"
        self.s.hasta(lambda: parcial.exists() and parcial.stat().st_size > 1000 and (self.ok("GET", "/api/estado")["avance"] or {}).get("parte")); self.s.matar(); self.assertTrue(parcial.exists()); self.assertEqual(destino.read_text(), "anterior")
        self.s.abrir(); self.assertFalse(parcial.exists()); self.assertEqual([self.ver(x["id"])["estado"] for x in (e, otra)], ["interrumpida"] * 2); self.assertEqual(destino.read_text(), "anterior")
        self.ok("POST", f"/api/exportaciones/{e['id']}/reintentar"); self.s.hasta(lambda: self.ver(e["id"])["estado"] == "exportando"); self.assertEqual(self.s.pedir("POST", f"/api/exportaciones/{e['id']}/quitar")[0], 409)
        self.s.hasta(parcial.exists); self.ok("POST", f"/api/exportaciones/{e['id']}/cancelar"); self.esperar(e["id"], "cancelada"); self.assertFalse(parcial.exists()); self.assertEqual(destino.read_text(), "anterior")
    def test_corte_justo_al_guardar(self):
        self.s.apagar(); datos = Datos(self.d); bd = BaseDatos(datos.bd); u = Uniones(bd, datos)
        try:
            estados = []
            for hecho, texto in ((False, b"12345"), (True, b"12345"), (False, b"123")):
                e = u.crear({}, self.r / f"g{len(estados)}.mp4"); u.poner(e["id"], "guardando", dict(bytes=5)); (Path(e["destino"]) if hecho else u.parcial(e)).write_bytes(texto); u.recuperar()
                estados.append((u.exportacion(e["id"])["estado"], Path(e["destino"]).exists(), u.parcial(e).exists()))
            self.assertEqual(estados, [("terminada", True, False), ("terminada", True, False), ("interrumpida", False, False)])
        finally: bd.cerrar()

class ConLaCola(Base):
    def test_un_video_largo_se_une_solo(self):
        t = self.ok("POST", "/api/trabajos", dict(motor="prueba", ve="mar", duracion=3.1))["id"]; uno = self.ok("POST", "/api/trabajos", dict(motor="prueba", ve="mar", duracion=1))["id"]
        self.s.hasta(lambda: self.s.trabajo(uno)["estado"] == "terminado"); todas = self.ok("GET", "/api/estado")["exportaciones"]; self.assertEqual([e["trabajo"] for e in todas], [t])
        e = self.esperar(todas[0]["id"]); self.assertEqual((e["resultado"]["fotogramas"], e["resultado"]["sin_recodificar"], e["resultado"]["ia"]), (75, True, True)); self.assertLess(e["resultado"]["diferencia_ms"], 100)
        clips = self.s.trabajo(t)["clips"]; r = self.ok("POST", "/api/medios", dict(clips=[c["id"] for c in clips])); u = self.ok("POST", "/api/union", self.union([m["id"] for m in r["medios"]], quitar_repetidos=True)); self.assertEqual(u["plan"]["encadenados"], 2); self.assertAlmostEqual(u["plan"]["duracion"], 73 / 24, 3)
        self.ok("POST", f"/api/clips/{clips[1]['id']}/regenerar", {}); self.s.hasta(lambda: len(self.ok("GET", "/api/estado")["exportaciones"]) == 2); n = self.esperar(self.ok("GET", "/api/estado")["exportaciones"][-1]["id"]); self.assertNotEqual(n["destino"], e["destino"]); self.assertTrue(Path(e["destino"]).exists())
    def test_exporta_mientras_genera_sin_usar_la_gpu(self):
        i = self.anadir(crear(self.r / "a.mp4")); t = self.ok("POST", "/api/trabajos", dict(motor="prueba", ve="lento", duracion=5))["id"]; self.s.hasta(lambda: self.s.trabajo(t)["estado"] == "generando")
        _, e = self.exportar(self.union(i, resolucion="480")); r = self.esperar(e["id"])["resultado"]; self.assertEqual(r["codificador"], "CPU"); self.assertEqual(self.s.trabajo(t)["estado"], "generando")
if __name__ == "__main__": unittest.main()
