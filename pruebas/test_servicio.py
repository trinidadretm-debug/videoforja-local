"""El servicio verdadero en su propio proceso, con un motor que crea videos reales con FFmpeg."""
import asyncio, json, os, subprocess, sys, tempfile, time, unittest, urllib.error, urllib.request
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent)); sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from cliente import Servicio
from servicio.medios.verificar import BIN, comprobar_clip

class Base(unittest.TestCase):
    def setUp(self):
        self.t = tempfile.TemporaryDirectory(ignore_cleanup_errors=True); self.d = Path(self.t.name) / "con espacios ñ"
        self.d.mkdir(); self.s = Servicio(self.d).abrir()
    def tearDown(self): self.s.apagar(); self.t.cleanup()
    def crear(self, ve="mar", duracion=1.0, **k):
        c, t = self.s.pedir("POST", "/api/trabajos", dict(motor="prueba", ve=ve, duracion=duracion, **k))
        self.assertEqual(c, 201, t); return t["id"]
    def esperar(self, id_, estado):
        def ok():
            t = self.s.trabajo(id_)
            if t["estado"] in ("error", "terminado", "cancelado") and t["estado"] != estado: self.fail(t)
            return t if t["estado"] == estado else None
        return self.s.hasta(ok)

class Trabajos(Base):
    def test_no_escribe_encima_de_un_clip_de_otra_lista(self):
        viejo = self.d / "clips" / "00001" / "001-v1.mp4"; viejo.parent.mkdir(); viejo.write_bytes(b"de antes")
        t = self.esperar(self.crear(), "terminado"); self.assertEqual(t["id"], 1); self.assertTrue(comprobar_clip(viejo)["correcto"])
        self.assertEqual([f.read_bytes() for f in viejo.parent.glob("001-v1-anterior-*.mp4")], [b"de antes"])
    def test_base_nueva_descarta_las_copias_ligeras(self):
        ligera = self.d / "ligeras" / "1.mp4"; ligera.write_bytes(b"x"); self.s.apagar(); self.s.abrir(); self.assertTrue(ligera.exists()); self.s.apagar()
        for f in self.d.glob("videoforja*.sqlite3*"): f.write_bytes(b"basura" * 2000)
        self.s.abrir(); self.assertFalse(ligera.exists()); self.assertIn("se creó una nueva", self.s.pedir("GET", "/api/estado")[1]["aviso"])
    def test_clips_encadenados(self):
        t = self.esperar(self.crear(duracion=3.1), "terminado"); self.assertEqual(len(t["clips"]), 3)
        for c in t["clips"]:
            f = self.d / "clips" / c["resultado"]["archivo"]
            self.assertTrue(comprobar_clip(f, 448, 256, 25)["correcto"])
        self.s.hasta(lambda: not list((self.d / "temporal").iterdir()))  # la unión automática borra lo suyo al acabar
        c, est = self.s.pedir("GET", "/api/estimacion?motor=prueba&formato=16:9&calidad=rapida&duracion=1")
        self.assertTrue(est["medido"])
        _, est = self.s.pedir("GET", "/api/estimacion?motor=prueba&formato=1:1&calidad=rapida&duracion=1")
        self.assertEqual(est["texto"], "Sin medir")
        c, b = self.s.pedir("GET", f"/api/clips/{t['clips'][0]['id']}/archivo", Range="bytes=0-9"); self.assertEqual((c, len(b)), (206, 10))
    def test_falta_de_vram(self):
        t = self.esperar(self.crear("poca memoria", 2), "terminado")
        self.assertEqual((len(t["cambios"]), t["nivel"]), (2, 2)); self.assertIn("resolución", t["cambios"][1])
        self.assertEqual((t["clips"][1]["resultado"]["ancho"], t["clips"][1]["resultado"]["alto"]), (336, 256))
        a, b = self.crear("sin memoria"), self.crear("mar")
        t = self.esperar(a, "error"); self.assertIn("VRAM", t["error"]["causa"]); self.assertEqual(len(t["cambios"]), 2)
        self.esperar(b, "terminado")
    def test_un_fallo_no_para_la_cola(self):
        a, b, c = self.crear("falla"), self.crear("revienta"), self.crear()
        self.esperar(a, "error"); t = self.esperar(b, "error"); self.assertNotIn("inesperado\"", json.dumps(t["error"]))
        self.esperar(c, "terminado")
    def test_cancelar_y_reintentar(self):
        a, b = self.crear("lento"), self.crear()
        self.s.hasta(lambda: self.s.trabajo(a)["estado"] == "generando")
        self.assertEqual(self.s.pedir("POST", f"/api/trabajos/{a}/cancelar")[0], 200)
        self.esperar(b, "terminado"); self.assertEqual(self.s.trabajo(a)["estado"], "cancelado")
        self.assertEqual(self.s.pedir("POST", f"/api/trabajos/{a}/cancelar")[0], 409)
        self.assertEqual(self.s.pedir("POST", f"/api/trabajos/{a}/reintentar")[0], 200); self.esperar(a, "terminado")
    def test_regenerar_un_clip(self):
        a = self.crear(duracion=2); t = self.esperar(a, "terminado"); viejo = t["clips"][0]["resultado"]["archivo"]
        self.assertEqual(self.s.pedir("POST", f"/api/clips/{t['clips'][0]['id']}/regenerar", {})[0], 200)
        n = self.esperar(a, "terminado"); self.assertNotEqual(n["clips"][0]["resultado"]["archivo"], viejo)
        self.assertEqual(n["clips"][1], t["clips"][1]); self.assertTrue((self.d / "clips" / viejo).exists())
    def test_pausar(self):
        self.s.pedir("POST", "/api/cola/pausar"); a = self.crear(); time.sleep(0.5)
        self.assertEqual(self.s.trabajo(a)["estado"], "en_cola"); self.s.pedir("POST", "/api/cola/reanudar"); self.esperar(a, "terminado")
    def test_imagen_inicial(self):
        f = Path(self.t.name) / "foto.png"; malo = Path(self.t.name) / "falsa.png"; malo.write_text("#EXTM3U\nhttp://x/")
        subprocess.run([str(BIN / "ffmpeg.exe"), "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=300x200", "-frames:v", "1", str(f)], check=True)
        antes = f.read_bytes(); self.esperar(self.crear(imagen=str(f)), "terminado"); self.assertEqual(f.read_bytes(), antes)
        for x in (str(malo), "foto.png", r"\\equipo\x\foto.png", str(f.parent), str(BIN / "ffmpeg.exe")):
            c, r = self.s.pedir("POST", "/api/trabajos", dict(motor="prueba", ve="x", imagen=x)); self.assertEqual(c, 400, x); self.assertIn("que_hacer", r)
        self.assertEqual(len(list((self.d / "entradas").iterdir())), 1)
    def test_instalar(self):
        self.assertEqual(self.s.pedir("POST", "/api/motores/prueba/instalar", {"acepta_licencias": False})[0], 422)
        self.assertEqual(self.s.pedir("POST", "/api/motores/prueba/instalar", {"acepta_licencias": True})[0], 202)
        self.assertEqual(self.s.pedir("POST", "/api/motores/prueba/instalar", {"acepta_licencias": True})[0], 409)
        self.esperar(self.crear(), "terminado")

class Pantallas(Base):
    def test_quitar_y_restaurar(self):
        a = self.crear("lento"); self.assertEqual(self.s.pedir("POST", f"/api/trabajos/{a}/quitar")[0], 409)
        t = self.esperar(a, "terminado"); f = self.d / "clips" / t["clips"][0]["resultado"]["archivo"]
        self.assertEqual(self.s.pedir("POST", f"/api/trabajos/{a}/quitar")[0], 200)
        self.assertEqual(self.s.pedir("GET", "/api/trabajos")[1], []); self.assertTrue(f.exists())
        self.s.matar(); self.s.abrir(); self.assertEqual(self.s.pedir("GET", "/api/trabajos")[1], [])
        self.s.pedir("POST", f"/api/trabajos/{a}/restaurar"); self.assertEqual(len(self.s.pedir("GET", "/api/trabajos")[1]), 1)
    def test_imagen_importada_y_miniatura(self):
        f = Path(self.t.name) / "foto.png"
        subprocess.run([str(BIN / "ffmpeg.exe"), "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=300x200", "-frames:v", "1", str(f)], check=True)
        c, i = self.s.pedir("POST", "/api/imagenes", dict(ruta=str(f))); self.assertEqual(c, 201)
        self.s.pedir("POST", "/api/imagenes", dict(ruta=str(f)))
        self.assertEqual(self.s.pedir("GET", f"/api/imagenes/{i['id']}")[1], f.read_bytes())
        for malo in ("servicio.json", "..%5Cservicio.json", "0" * 32 + ".png"): self.assertEqual(self.s.pedir("GET", f"/api/imagenes/{malo}")[0], 404)
        t = self.esperar(self.crear(imagen_id=i["id"]), "terminado"); self.assertEqual((t["modo"], t["imagen"]), ("imagen", i["id"]))
        for _ in range(2):
            c, b = self.s.pedir("GET", f"/api/clips/{t['clips'][0]['id']}/miniatura"); self.assertEqual((c, b[:2]), (200, b"\xff\xd8"))
        self.s.apagar(); self.s.abrir(); self.assertEqual([x.name for x in (self.d / "entradas").iterdir()], [i["id"]])
    def test_medir_y_mediciones(self):
        antes = self.s.pedir("GET", "/api/motores/prueba/mediciones")[1]; self.assertEqual(len(antes), 6); self.assertTrue(all(x["medido"] is None for x in antes))
        c, t = self.s.pedir("POST", "/api/motores/prueba/medir", dict(formato="1:1", calidad="rapida")); self.assertEqual((c, len(t["clips"])), (201, 1))
        self.esperar(t["id"], "terminado"); hechos = [x for x in self.s.pedir("GET", "/api/motores/prueba/mediciones")[1] if x["medido"]]
        self.assertEqual([(x["formato"], x["con_imagen"]) for x in hechos], [("1:1", False)])
        self.assertEqual(self.s.pedir("POST", "/api/motores/prueba/medir", dict(formato="1:1", calidad="alta"))[0], 400)
    def test_liberar_memoria(self):
        a = self.crear("lento"); self.s.hasta(lambda: self.s.trabajo(a)["estado"] == "generando")
        self.assertEqual(self.s.pedir("POST", "/api/motores/liberar")[0], 409)
        self.esperar(a, "terminado"); self.s.hasta(lambda: self.s.pedir("GET", "/api/estado")[1]["cola"]["activo"] is None)
        self.assertEqual(self.s.pedir("POST", "/api/motores/liberar")[0], 200); self.esperar(self.crear(), "terminado")
    def test_detener_instalacion(self):
        self.assertEqual(self.s.pedir("POST", "/api/motores/prueba/instalar/cancelar")[0], 409)
        self.s.pedir("POST", "/api/motores/prueba/instalar", {"acepta_licencias": True})
        c, i = self.s.pedir("POST", "/api/motores/prueba/instalar/cancelar"); self.assertEqual((c, i["estado"]), (200, "cancelada"))
        self.esperar(self.crear(), "terminado")
    def test_origen_de_la_app(self):
        def cab(origen):
            r = urllib.request.Request(f"http://127.0.0.1:{self.s.con['puerto']}/api/estado", method="OPTIONS", headers={
                "Origin": origen, "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "authorization"})
            try: return urllib.request.urlopen(r, timeout=10).headers.get("access-control-allow-origin")
            except urllib.error.HTTPError as e: return e.headers.get("access-control-allow-origin")
        self.assertEqual(cab("http://tauri.localhost"), "http://tauri.localhost"); self.assertIsNone(cab("https://malo.example"))
    def test_se_apaga_con_la_app(self):
        self.s.apagar(); con = self.d / "servicio.json"
        p = subprocess.Popen([sys.executable, *self.s.orden, "--con-app"], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                             env={**os.environ, "VIDEOFORJA_DATOS": str(self.d)})
        self.s.p = p; self.s.hasta(con.exists); time.sleep(0.5); self.assertIsNone(p.poll())
        p.stdin.close(); self.assertEqual(p.wait(20), 0); self.assertFalse(con.exists())

class Seguridad(Base):
    def test_accesos(self):
        self.assertEqual(self.s.pedir("GET", "/api/estado", token="mala")[0], 401)
        self.assertEqual(self.s.pedir("GET", "/api/estado", Host="malo.example")[0], 400)
        for r in ("/docs", "/openapi.json"): self.assertEqual(self.s.pedir("GET", r)[0], 404)
        import psutil
        self.assertEqual({c.laddr.ip for c in psutil.Process(self.s.con["pid"]).net_connections() if c.status == "LISTEN"}, {"127.0.0.1"})
    def test_datos_no_validos(self):
        for k in (dict(ve=" "), dict(duracion=0), dict(formato="4:3"), dict(semilla=-1), dict(otro=1)):
            c, r = self.s.pedir("POST", "/api/trabajos", dict(dict(motor="prueba", ve="x"), **k)); self.assertEqual(c, 422, k); self.assertIn("causa", r)
        self.assertEqual(self.s.pedir("GET", "/api/trabajos/99")[0], 404)
    def test_una_sola_copia(self):
        r = subprocess.run([sys.executable, *self.s.orden], env={**os.environ, "VIDEOFORJA_DATOS": str(self.d)}, capture_output=True, timeout=30)
        self.assertEqual(r.returncode, 3); self.assertEqual(self.s.pedir("GET", "/api/estado")[0], 200)
    def test_websocket(self):
        from websockets.asyncio.client import connect
        from websockets.exceptions import ConnectionClosed
        async def ver():
            url = f"ws://127.0.0.1:{self.s.con['puerto']}/ws"
            async with connect(url) as w:
                await w.send('{"token":"mala"}')
                with self.assertRaises(ConnectionClosed): await asyncio.wait_for(w.recv(), 5)
                self.assertEqual(w.close_code, 4401)
            tipos = set()
            async with connect(url) as w:
                await w.send(json.dumps(dict(token=self.s.con["token"])))
                primero = json.loads(await w.recv()); self.assertEqual(primero["tipo"], "estado")
                await asyncio.to_thread(self.crear)
                async with asyncio.timeout(15):
                    while True:
                        e = json.loads(await w.recv()); tipos.add(e["tipo"])
                        if e["tipo"] == "trabajo" and e["trabajo"]["estado"] == "terminado": break
            self.assertLessEqual({"trabajo", "progreso", "medicion"}, tipos)
        asyncio.run(ver())

class CierreForzado(Base):
    def test_matar_y_continuar(self):
        a, b = self.crear("lento", 3.1), self.crear()
        self.s.hasta(lambda: [c["estado"] for c in self.s.trabajo(a)["clips"]][:2] == ["terminado", "generando"])
        hecho = self.s.trabajo(a)["clips"][0]; f = self.d / "clips" / hecho["resultado"]["archivo"]; antes = (f.read_bytes(), f.stat().st_mtime_ns)
        self.s.matar(); self.s.abrir()
        _, r = self.s.pedir("GET", "/api/recuperacion"); self.assertTrue(r["pendiente"]); self.assertEqual(r["clips_conservados"], 1)
        self.assertEqual([self.s.trabajo(x)["estado"] for x in (a, b)], ["interrumpido", "en_cola"])
        time.sleep(0.3); self.assertEqual(self.s.trabajo(b)["estado"], "en_cola")
        self.assertEqual(self.s.pedir("POST", "/api/recuperacion", dict(accion="continuar"))[0], 200)
        t = self.esperar(a, "terminado"); self.esperar(b, "terminado")
        self.assertEqual(t["clips"][0], hecho); self.assertEqual((f.read_bytes(), f.stat().st_mtime_ns), antes)
    def test_cortes_repetidos(self):
        a = self.crear("lento", 4.1); total = 0
        for espera in (0.2, 1.9, 0.9, 2.3):
            time.sleep(espera); hechos = [c["id"] for c in self.s.trabajo(a)["clips"] if c["estado"] == "terminado"]
            self.s.matar(); self.s.abrir()
            ahora = [c["id"] for c in self.s.trabajo(a)["clips"] if c["estado"] == "terminado"]
            self.assertLessEqual(set(hechos), set(ahora)); total = len(ahora)
            self.s.pedir("POST", "/api/recuperacion", dict(accion="continuar"))
        t = self.esperar(a, "terminado"); self.assertGreater(total, 0); self.assertTrue(all(c["version"] == 1 for c in t["clips"]))
    def test_cierre_normal_generando(self):
        a = self.crear("lento"); self.s.hasta(lambda: self.s.trabajo(a)["estado"] == "generando")
        self.s.apagar(); self.assertEqual(self.s.p.returncode, 0); self.assertFalse((self.d / "servicio.json").exists())
        self.s.abrir(); self.assertEqual(self.s.trabajo(a)["estado"], "interrumpido")

if __name__ == "__main__": unittest.main()
