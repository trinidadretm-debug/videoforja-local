import json, os, sqlite3, sys, tempfile, time, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from servicio.bd import BaseDatos
from servicio.cola.almacen import Almacen
from servicio.cola import recuperacion as rec
from servicio.errores import ErrorUsuario

BUENO = dict(correcto=True, video=dict(ancho=512, alto=512, fotogramas=121))
def comprobar(ruta, **k): return BUENO if ruta.read_bytes().startswith(b"bueno") else dict(correcto=False)

class Base(unittest.TestCase):
    def setUp(self):
        self.t = tempfile.TemporaryDirectory(); self.d = Path(self.t.name); self.abrir()
    def tearDown(self): self.bd.cerrar(); self.t.cleanup()
    def abrir(self): self.bd = BaseDatos(self.d / "x.sqlite3"); self.a = Almacen(self.bd, self.d / "clips")
    def reabrir(self): self.bd.cerrar(); self.abrir(); return rec.recuperar(self.a, comprobar)
    def crear(self, n=3, ve="mar"):
        return self.a.crear(semillas=list(range(n)), motor="m", modo="texto", ve=ve, oye="", imagen=None, formato="1:1",
                            calidad="rapida", ancho=512, alto=512, duracion=5.0 * n, fotogramas=121)
    def video(self, clip, texto=b"bueno"):
        f = self.a.destino(clip); f.parent.mkdir(parents=True, exist_ok=True); f.write_bytes(texto); return f
    def terminar(self, clip):
        self.a.empezar_clip(clip["id"]); f = self.video(clip)
        self.a.terminar_clip(clip["id"], rec.resultado_de(self.a, f, clip, BUENO))
    def estados(self, id_): return [c["estado"] for c in self.a.trabajo(id_)["clips"]]

class Cola(Base):
    def test_varios_hilos_a_la_vez(self):
        import threading
        fallos, hasta = [], time.time() + 1.5
        def leer(k):
            try:
                while time.time() < hasta:
                    f = self.bd.con.execute("SELECT ? AS n, 'x' AS t", (k,)).fetchone(); assert (f["n"], f["t"]) == (k, "x"), tuple(f)
            except Exception as e: fallos.append(repr(e))
        def escribir(k):
            try:
                while time.time() < hasta:
                    with self.bd.cambio() as c:
                        for v in "ab": c.execute("INSERT OR REPLACE INTO ajustes VALUES(?,?)", (f"hilo{k}", v))
            except Exception as e: fallos.append(repr(e))
        hilos = [threading.Thread(target=f, args=(k,)) for k in range(4) for f in (leer, escribir)]
        for h in hilos: h.start()
        for h in hilos: h.join()
        self.assertEqual(fallos, [])
    def test_orden_de_llegada(self):
        a, b = self.crear(1), self.crear(1)
        self.assertEqual(self.a.siguiente()["id"], a["id"])
        self.a.poner_estado(a["id"], "terminado"); self.assertEqual(self.a.siguiente()["id"], b["id"])
    def test_escritura_completa(self):
        self.assertEqual(self.bd.con.execute("PRAGMA journal_mode").fetchone()[0], "wal")
        self.assertEqual(self.bd.con.execute("PRAGMA synchronous").fetchone()[0], 2)
    def test_transaccion_todo_o_nada(self):
        t = self.crear()
        with self.assertRaises(RuntimeError), self.bd.cambio() as c:
            c.execute("UPDATE trabajos SET estado='error'"); raise RuntimeError
        self.assertEqual(self.a.trabajo(t["id"])["estado"], "en_cola")
    def test_cancelar_conserva_terminados(self):
        t = self.crear(); self.terminar(t["clips"][0]); self.a.cancelar(t["id"])
        self.assertEqual(self.estados(t["id"]), ["terminado", "cancelado", "cancelado"])
        self.a.reintentar(t["id"]); self.assertEqual(self.estados(t["id"]), ["terminado", "pendiente", "pendiente"])
    def test_regenerar_conserva_el_anterior(self):
        t = self.crear(2); [self.terminar(c) for c in t["clips"]]; self.a.poner_estado(t["id"], "terminado")
        viejo = self.a.archivo(self.a.clip(t["clips"][0]["id"]))
        self.a.regenerar(self.a.clip(t["clips"][0]["id"]), 99, False)
        c = self.a.clip(t["clips"][0]["id"])
        self.assertNotEqual(self.a.destino(c), viejo); self.assertEqual(self.estados(t["id"]), ["pendiente", "terminado"])
        self.a.cancelar(t["id"]); c = self.a.clip(c["id"])
        self.assertEqual((c["estado"], c["semilla"], self.a.archivo(c)), ("terminado", 0, viejo))
        self.assertTrue(viejo.exists()); self.assertEqual(self.a.trabajo(t["id"])["estado"], "terminado")
    def test_regenerar_en_cola_se_rechaza(self):
        t = self.crear(1)
        with self.assertRaises(ErrorUsuario): self.a.regenerar(self.a.clip(t["clips"][0]["id"]), 1, False)
    def test_estimacion_solo_con_mediciones(self):
        self.assertIsNone(self.a.estimar("m", "G", 512, 512, 121, False))
        t = self.crear(1)
        self.a.terminar_clip(t["clips"][0]["id"], {}, dict(motor="m", gpu="G", ancho=512, alto=512, fotogramas=121,
            con_imagen=0, segundos=100, vram_mib=7000, ram_mib=9, temperatura=60))
        self.assertEqual(self.a.estimar("m", "G", 512, 512, 121, False)["segundos_por_clip"], 100)
        self.assertIsNone(self.a.estimar("m", "otra", 512, 512, 121, False))

class Recuperacion(Base):
    def test_continua_desde_el_ultimo_terminado(self):
        t = self.crear(); self.a.poner_estado(t["id"], "generando")
        self.terminar(t["clips"][0]); self.a.empezar_clip(t["clips"][1]["id"])
        r = self.reabrir()
        self.assertEqual(self.a.trabajo(t["id"])["estado"], "interrumpido"); self.assertIsNone(self.a.siguiente())
        self.assertEqual(self.estados(t["id"]), ["terminado", "pendiente", "pendiente"])
        self.assertEqual((r["clips_conservados"], r["clips_por_repetir"]), (1, 2)); self.assertTrue(self.a.ajuste(rec.PENDIENTE))
        rec.continuar(self.a); self.assertEqual(self.a.siguiente()["id"], t["id"]); self.assertFalse(self.a.ajuste(rec.PENDIENTE))
    def test_corte_entre_guardar_y_anotar(self):
        t = self.crear(2); self.a.poner_estado(t["id"], "generando")
        self.a.empezar_clip(t["clips"][0]["id"]); self.video(t["clips"][0])
        self.reabrir(); c = self.a.trabajo(t["id"])["clips"][0]
        self.assertEqual(c["estado"], "terminado"); self.assertTrue(c["resultado"]["recuperado"])
    def test_archivo_a_medias_se_repite(self):
        t = self.crear(1); self.a.poner_estado(t["id"], "generando")
        self.a.empezar_clip(t["clips"][0]["id"]); self.video(t["clips"][0], b"roto")
        self.reabrir(); self.assertEqual(self.estados(t["id"]), ["pendiente"])
    def test_detecta_terminado_incompleto(self):
        a, b = self.crear(1, "a"), self.crear(2, "b")
        for t in (a, b): self.terminar(t["clips"][0])
        self.a.poner_estado(a["id"], "terminado"); self.a.poner_estado(b["id"], "generando")
        for t in (a, b): self.video(t["clips"][0], b"bu")
        r = self.reabrir(); self.assertEqual(len(r["archivos_incompletos"]), 2)
        self.assertEqual(self.estados(a["id"]), ["error"]); self.assertEqual(self.a.trabajo(a["id"])["estado"], "error")
        self.assertIn("que_hacer", self.a.trabajo(a["id"])["error"]); self.assertEqual(self.estados(b["id"]), ["pendiente"] * 2)
        self.a.reintentar(a["id"])
    def test_cancelado_no_revive(self):
        t = self.crear(2); self.a.poner_estado(t["id"], "generando"); self.a.cancelar(t["id"])
        self.a.empezar_clip(t["clips"][0]["id"]); self.reabrir()
        self.assertEqual(self.a.trabajo(t["id"])["estado"], "cancelado"); self.assertEqual(self.estados(t["id"]), ["cancelado"] * 2)
    def test_descartar(self):
        a, b = self.crear(2), self.crear(1); self.a.poner_estado(a["id"], "generando"); self.terminar(a["clips"][0])
        self.reabrir(); rec.descartar(self.a, [a["id"]])
        self.assertEqual(self.estados(a["id"]), ["terminado", "cancelado"]); self.assertTrue(self.a.ajuste(rec.PENDIENTE))
        rec.descartar(self.a, [b["id"]]); self.assertFalse(self.a.ajuste(rec.PENDIENTE))
    def test_sin_pendientes_no_pregunta(self):
        t = self.crear(1); self.terminar(t["clips"][0]); self.a.poner_estado(t["id"], "terminado")
        self.reabrir(); self.assertFalse(self.a.ajuste(rec.PENDIENTE))
    def test_base_danada_vuelve_a_la_copia(self):
        t = self.crear(1); self.bd.cerrar(); self.abrir()  # al abrir se hace la copia
        self.bd.cerrar(); (self.d / "x.sqlite3").write_bytes(b"basura" * 2000)
        for s in ("-wal", "-shm"): (self.d / f"x.sqlite3{s}").unlink(missing_ok=True)
        self.abrir(); self.assertIn("copia", self.bd.aviso); self.assertEqual(self.a.trabajo(t["id"])["ve"], "mar")
        self.assertTrue(list(self.d.glob("*.danada-*")))

class Guardar(unittest.TestCase):
    def test_guarda_en_el_mismo_disco_y_en_otro(self):
        from servicio.medios.archivos import guardar
        from servicio.rutas import RAIZ
        with tempfile.TemporaryDirectory() as a, tempfile.TemporaryDirectory(dir=RAIZ / "pruebas") as b:
            for origen, destino in ((a, a), (a, b), (b, a)):
                o, d = Path(origen) / "o.bin", Path(destino) / "sub" / "d.bin"; o.write_bytes(b"video")
                guardar(o, d); self.assertEqual(d.read_bytes(), b"video"); self.assertFalse(o.exists())
                self.assertEqual([x.name for x in d.parent.iterdir()], ["d.bin"])

class PocaVRAM(unittest.TestCase):
    def test_avisa_si_otros_ocupan_la_gpu(self):
        from types import SimpleNamespace as N
        from servicio.cola.trabajador import Trabajador
        def aviso(usada, abierto=False, total=8192):
            t = Trabajador.__new__(Trabajador); t.poca_vram = None
            t.monitor = N(muestra=dict(vram_mib=usada), equipo=dict(vram_total_mib=total))
            t._revisar_vram(N(abierto=lambda: abierto, vram_libre_mib=6400)); return t.poca_vram
        self.assertIn("4,9 GB", aviso(5067)["causa"])
        for x in (aviso(1269), aviso(5067, True), aviso(None), aviso(5067, total=None)): self.assertIsNone(x)

if __name__ == "__main__": unittest.main()
