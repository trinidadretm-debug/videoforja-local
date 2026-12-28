"""Motor solo para pruebas: crea videos reales con FFmpeg. El servicio nunca lo carga."""
import asyncio, hashlib, subprocess, uuid
from servicio.errores import Cancelado, ErrorUsuario, FaltaVRAM
from servicio.medios.verificar import BIN
from servicio.motores.base import Generado, VideoEngine

class MotorDePrueba(VideoEngine):
    id = "prueba"; nombre = "Prueba"; fps = 24.0; fotogramas_por_clip = 25
    con_sonido = con_imagen_inicial = True
    tamanos = {(f, "rapida"): t for f, t in (("16:9", (448, 256)), ("9:16", (256, 448)), ("1:1", (384, 384)))}
    def __init__(self, carpeta):
        self.falta = carpeta.parent / "sin-instalar"
        self.raiz = carpeta.parent / "raiz"; self.carpeta, self.parar, self.pedidos, self.descargas = carpeta, False, [], 0
    def check_requirements(self, equipo):
        return [dict(causa="El modelo no está instalado.", que_hacer="Instálalo.", instalar=True)] if self.falta.exists() else []
    def licencias(self): return [dict(nombre="Archivo de prueba", licencia="MIT", bytes=2 * 10**9, origen="ejemplo/prueba")]
    def archivos(self):
        a = lambda n, b: dict(nombre=n, destino=f"modelos/{n}", url=f"https://ejemplo/{n}", bytes=len(b), sha256=hashlib.sha256(b).hexdigest())
        return [a("uno.bin", b"1" * 1500000), a("dos.bin", b"2" * 1500000), a("tres.bin", b"3" * 2500000)]
    def limites(self): return ["Solo para pruebas."]
    async def install(self, avisar):
        for i in range(20 if self.falta.exists() else 2):
            avisar("Descargando", i * 10**8, 2 * 10**9); await asyncio.sleep(0.1)
        self.falta.unlink(missing_ok=True)
    async def cancel(self): self.parar = True
    async def unload(self): self.descargas += 1
    async def generate(self, p, nivel, avisar):
        self.parar = False; self.pedidos.append((p, nivel))
        for i in range(30 if "lento" in p.ve else 2):
            avisar("Generando", i + 1, 30); await asyncio.sleep(0.05)
            if self.parar: raise Cancelado
        if "sin memoria" in p.ve or ("poca memoria" in p.ve and nivel < 2): raise FaltaVRAM("OutOfMemoryError")
        if "falla" in p.ve: raise ErrorUsuario("Falló a propósito.", "Es una prueba.")
        if "revienta" in p.ve: raise RuntimeError("inesperado")
        f = self.carpeta / f"{uuid.uuid4().hex}.mp4"
        await asyncio.to_thread(subprocess.run, [str(BIN / "ffmpeg.exe"), "-v", "error", "-f", "lavfi", "-i",
            f"testsrc2=s={p.ancho}x{p.alto}:r=24", "-f", "lavfi", "-i", "sine=440", "-frames:v", str(p.fotogramas),
            "-t", str(p.fotogramas / 24), "-pix_fmt", "yuv420p", str(f)], check=True)
        return Generado(f, {"arranque": 0.0})
