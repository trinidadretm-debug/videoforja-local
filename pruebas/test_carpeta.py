"""La carpeta que la persona elige para los videos nuevos."""
import shutil, sys, unittest
from pathlib import Path
from unittest import mock
sys.path[:0] = [str(Path(__file__).resolve().parent), str(Path(__file__).resolve().parent.parent)]
import test_cola, test_servicio
from servicio import carpeta
from servicio.cola import recuperacion as rec
from servicio.medios.verificar import comprobar_clip
from servicio.rutas import RAIZ, Datos

class EnElServicio(test_servicio.Base):
    def setUp(self): super().setUp(); self.v = Path(self.t.name) / "Mis videos ñ"; self.v.mkdir()
    def poner(self, ruta): return self.s.pedir("POST", "/api/carpeta", dict(ruta=ruta and str(ruta)))
    def estado(self): return self.s.pedir("GET", "/api/estado")[1]
    def unido(self, id_): return Path(self.s.hasta(lambda: next((e for e in self.estado()["exportaciones"] if e["trabajo"] == id_ and e["estado"] == "terminada"), None))["destino"])
    def test_guarda_clips_y_videos(self):
        antes = self.crear("antes"); self.esperar(antes, "terminado"); self.assertFalse(self.estado()["carpeta"]["elegida"])
        c, r = self.poner(self.v); self.assertEqual((c, r["ruta"], r["elegida"]), (200, str(self.v.resolve()), True))
        id_ = self.crear("un faro: ¿de noche?", 2); t = self.esperar(id_, "terminado"); f = Path(t["clips"][0]["resultado"]["archivo"])
        self.assertEqual(f, self.v.resolve() / "clips" / f"{id_:05d}-un-faro-de-noche" / "001-v1.mp4"); self.assertTrue(comprobar_clip(f)["correcto"])
        self.assertEqual(self.unido(id_).parent, self.v.resolve()); self.assertEqual(self.s.pedir("GET", f"/api/clips/{t['clips'][1]['id']}/archivo", Range="bytes=0-9")[0], 206)
        self.s.apagar(); self.s.abrir(); self.assertTrue(self.estado()["carpeta"]["elegida"]); self.assertEqual(self.s.trabajo(id_)["estado"], "terminado")
        self.assertEqual(self.poner(None)[1]["elegida"], False); n = self.crear("después", 2); t = self.esperar(n, "terminado"); self.assertEqual(t["clips"][0]["resultado"]["archivo"], f"{n:05d}/001-v1.mp4")
        self.assertEqual(self.unido(n).parent, self.d.resolve() / "exportados"); self.assertTrue(f.is_file()); self.assertEqual(self.s.trabajo(antes)["estado"], "terminado")
    def test_disco_desconectado(self):
        self.poner(self.v); id_ = self.crear(); self.esperar(id_, "terminado"); lejos = self.v.with_name("lejos"); self.s.apagar(); self.v.rename(lejos); self.s.abrir()
        self.assertEqual(self.s.trabajo(id_)["estado"], "terminado"); self.assertFalse(self.estado()["carpeta"]["disponible"])  # no se da por perdido
        clip = self.s.trabajo(id_)["clips"][0]["id"]; self.assertIn("Conecta su disco", self.s.pedir("GET", f"/api/clips/{clip}/archivo")[1]["que_hacer"])
        otro = self.crear(); self.assertIn("No se encuentra la carpeta", self.esperar(otro, "error")["error"]["causa"])
        lejos.rename(self.v); self.assertEqual(self.s.pedir("GET", f"/api/clips/{clip}/archivo", Range="bytes=0-9")[0], 206); self.s.pedir("POST", f"/api/trabajos/{otro}/reintentar"); self.esperar(otro, "terminado")
    def test_si_no_se_puede_guardar_el_clip_no_se_pierde(self):
        self.poner(self.v); (self.v / "clips").write_text("ocupado"); t = self.esperar(self.crear(), "terminado"); self.assertTrue((self.d / "clips" / t["clips"][0]["resultado"]["archivo"]).is_file())
    def test_carpetas_que_no_valen(self):
        for x in ("Videos", r"\\equipo\x", str(self.v / "no"), str(self.d), str(self.d / "clips"), str(RAIZ / "servicio"), ""): self.assertIn(self.poner(x)[0] if x else self.s.pedir("POST", "/api/carpeta", dict(ruta=""))[0], (400, 422), x)
        self.assertEqual(self.s.pedir("POST", "/api/carpeta", {})[0], 422); self.assertFalse(self.estado()["carpeta"]["elegida"]); self.assertEqual(list(self.v.iterdir()), [])
    def test_sin_permiso(self):
        with mock.patch.object(Path, "write_bytes", side_effect=PermissionError), self.assertRaisesRegex(Exception, "no permite"): carpeta._validar(str(self.v), Datos(self.d))

class Cortes(test_cola.Base):
    def elegir(self): v = self.d / "videos"; v.mkdir(); carpeta.elegir(self.bd, mock.Mock(raiz=self.d / "datos"), str(v)); return v
    def cortar(self, viejo=False):
        import os
        t = self.crear(1); self.a.poner_estado(t["id"], "generando"); self.a.empezar_clip(t["clips"][0]["id"]); f = self.video(t["clips"][0])
        if viejo: os.utime(f, (1e9, 1e9))
        self.reabrir(); return self.a.trabajo(t["id"])["clips"][0], f
    def test_corte_entre_guardar_y_anotar(self):
        v = self.elegir(); c, f = self.cortar(); self.assertEqual((c["estado"], self.a.archivo(c)), ("terminado", f)); self.assertTrue(f.is_relative_to(v.resolve()))
    def test_no_toma_por_nuevo_un_video_viejo(self):
        self.elegir(); c, f = self.cortar(viejo=True); self.assertEqual(c["estado"], "pendiente"); self.assertTrue(f.exists())
del test_cola, test_servicio
if __name__ == "__main__": unittest.main()
