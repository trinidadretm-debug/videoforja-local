"""Kandinsky 6.0 Lite destilado: 5 s con sonido, desde texto o desde una imagen inicial."""
from __future__ import annotations

import asyncio
import logging
import shutil
import uuid
from pathlib import Path

from ..errores import ErrorUsuario
from ..habla import en_espanol
from ..rutas import BASE_COMFY, COMFY, RAIZ
from . import instalador
from .base import Avisar, Generado, Peticion, VideoEngine
from .comfy import Comfy

log = logging.getLogger("videoforja.kandinsky6")
MANIFIESTO = RAIZ / "manifiestos" / "fase1.json"
ETAPAS = dict(modelo="Cargando el modelo", clip="Cargando el texto", vae="Cargando el decodificador",
              vae_audio="Preparando el sonido", positivo="Leyendo la descripción", negativo="Leyendo la descripción",
              foto="Leyendo la imagen inicial", referencia="Leyendo la imagen inicial", muestreo="Generando",
              imagenes="Creando los fotogramas", audio="Creando el sonido", guardar="Guardando el clip")


def textos(p: Peticion) -> tuple[str, str]:
    """El modelo solo respeta lo que se dice, y en qué idioma, si recibe las palabras entre <S> y <E>. Sin ellas se las inventa."""
    if not p.dice:
        return p.ve, p.oye
    if en_espanol(p.dice):
        return (f"{p.ve} Mueve los labios con claridad y dice en español: <S>{p.dice}<E>",
                f"Una voz habla en español, en primer plano. {p.oye}".strip())
    return (f"{p.ve} Looking natural, with clear lip movement, the person says: <S>{p.dice}<E>",
            f"Loudly, a clear voice speaking. {p.oye}".strip())


def flujo(p: Peticion, mosaico: int, prefijo: str, imagen: str | None = None) -> dict:
    n = lambda tipo, **e: {"class_type": tipo, "inputs": e}
    ve, oye = textos(p)
    g = {
        "modelo": n("UNETLoader", unet_name="kandinsky6_lite_distill_5s.safetensors", weight_dtype="default"),
        "clip": n("DualCLIPLoader", clip_name1="qwen_2.5_vl_7b_fp8_scaled.safetensors",
                  clip_name2="clip_l.safetensors", type="kandinsky5", device="default"),
        "vae": n("VAELoader", vae_name="hunyuan_video_vae_bf16.safetensors"),
        "vae_audio": n("Kandinsky6AudioVAELoader", tod_vae="v1-44.pth", bigvgan_dir="bigvgan_vocoder",
                       mode="44k", scaling_factor=0.417),
        "positivo": n("Kandinsky6TextEncode", clip=["clip", 0], video_caption=ve, audio_caption=oye),
        "negativo": n("Kandinsky6TextEncode", clip=["clip", 0], video_caption="", audio_caption=""),
        "vacio": n("Kandinsky6EmptyLatent", width=p.ancho, height=p.alto, length=p.fotogramas, fps=24.0, batch_size=1),
        "muestreo": n("Kandinsky6Sampler", model=["modelo", 0], seed=p.semilla, steps=10, cfg=1.0,
                      sampler_name="euler", scheduler="simple", positive=["positivo", 0],
                      negative=["negativo", 0], latent_image=["vacio", 0], denoise=1.0),
        "imagenes": n("VAEDecodeTiled", samples=["muestreo", 0], vae=["vae", 0], tile_size=mosaico,
                      overlap=64, temporal_size=32, temporal_overlap=8),
        "audio": n("Kandinsky6AudioVAEDecode", audio_vae=["vae_audio", 0], joint_latent=["muestreo", 0]),
        "video": n("CreateVideo", images=["imagenes", 0], audio=["audio", 0], fps=24.0),
        "guardar": n("SaveVideo", video=["video", 0], filename_prefix=prefijo, format="mp4", **{"format.codec": "h264"}),
    }
    if imagen:  # mismo orden de nodos que el flujo oficial de imagen a video
        g["foto"] = n("LoadImage", image=imagen)
        g["escala"] = n("ImageScale", image=["foto", 0], upscale_method="bilinear", width=p.ancho, height=p.alto,
                        crop="center")
        g["referencia"] = n("VAEEncode", pixels=["escala", 0], vae=["vae", 0])
        g["con_foto"] = n("Kandinsky6ImageToVideoAudio", positive=["positivo", 0], negative=["negativo", 0],
                          empty_latent=["vacio", 0], reference_latent=["referencia", 0])
        g["muestreo"]["inputs"] |= dict(positive=["con_foto", 0], negative=["con_foto", 1], latent_image=["con_foto", 2])
        g["sin_foto"] = n("Kandinsky6RemoveReferenceLatent", joint_latent=["muestreo", 0])
        g["imagenes"]["inputs"]["samples"] = g["audio"]["inputs"]["joint_latent"] = ["sin_foto", 0]
    return g


class Kandinsky6(VideoEngine):
    id = "kandinsky6-lite-distill"
    nombre = "Kandinsky 6.0 Lite"
    fps = 24.0
    fotogramas_por_clip = 121
    vram_libre_mib = 6400  # en las mediciones completas había de 6900 a 7500 MiB libres
    con_sonido = True
    con_imagen_inicial = True
    tamanos = {("1:1", "rapida"): (512, 512), ("16:9", "rapida"): (768, 432), ("9:16", "rapida"): (432, 768),
               ("1:1", "alta"): (640, 640), ("16:9", "alta"): (864, 480), ("9:16", "alta"): (480, 864)}

    def __init__(self, registros: Path):
        self.comfy = Comfy(registros)

    def limpiar_restos(self) -> None:
        """Borra lo que dejó a medias una generación cortada; solo archivos creados por este motor."""
        for carpeta in ("output", "input"):
            for f in (BASE_COMFY / carpeta).glob("videoforja-*"):
                f.unlink(missing_ok=True)

    def licencias(self) -> list[dict]:
        return instalador.licencias(instalador.leer_manifiesto(MANIFIESTO))

    def archivos(self) -> list[dict]:
        return instalador.leer_manifiesto(MANIFIESTO)["archivos"]

    def limites(self) -> list[str]:
        return ["Solo uso no comercial: el decodificador de sonido de MMAudio usa la licencia CC BY-NC 4.0.",
                "La licencia del decodificador de video de HunyuanVideo excluye la Unión Europea, el Reino Unido y Corea del Sur."]

    def check_requirements(self, equipo: dict) -> list[dict]:
        faltas = instalador.falta_visual_c()
        if equipo["marca"] != "NVIDIA":
            faltas.append(dict(causa=f"Este modelo necesita una GPU NVIDIA y se detectó: {equipo['gpu']}.",
                               que_hacer="Usa un equipo con GPU NVIDIA de 8 GB o más."))
        elif (equipo["vram_total_mib"] or 0) < 7500:
            faltas.append(dict(causa="La GPU tiene menos de 8 GB de VRAM.",
                               que_hacer="Usa una GPU de 8 GB o más."))
        m = instalador.leer_manifiesto(MANIFIESTO)
        con_modelos = instalador.modelos_completos(m)
        completo = (con_modelos
                    and (COMFY / "python_embeded" / "python.exe").is_file()
                    and all((BASE_COMFY / "custom_nodes" / n["nombre"] / ".commit").is_file() for n in m["nodos"]))
        if con_modelos and not completo:
            faltas.append(dict(causa="Los modelos ya están. Falta instalar ComfyUI, el programa que los usa.",
                               que_hacer="Pulsa Instalar en Modelos: no se vuelven a descargar los modelos.", instalar=True))
        elif not completo:
            faltas.append(dict(causa="El modelo no está instalado o está incompleto.",
                               que_hacer="Instálalo; la descarga continúa donde se quedó.", instalar=True))
        return faltas

    async def install(self, avisar: Avisar) -> None:
        await self.unload()
        await instalador.instalar(MANIFIESTO, [], avisar)

    async def generate(self, p: Peticion, nivel: int, avisar: Avisar) -> Generado:
        self.comfy.cancelado = False
        avisar("Abriendo el motor")
        arranque = await self.comfy.abrir(["--vram-headroom", "1.5"] if nivel else [])
        nombre, copia = f"videoforja-{uuid.uuid4().hex}", None
        try:
            if p.imagen:
                copia = BASE_COMFY / "input" / f"{nombre}{p.imagen.suffix.lower()}"
                await asyncio.to_thread(shutil.copyfile, p.imagen, copia)
            grafo = flujo(p, 192 if nivel else 256, nombre, copia.name if copia else None)
            archivo, tiempos = await self.comfy.ejecutar(grafo, avisar, ETAPAS)
        finally:
            if copia:
                copia.unlink(missing_ok=True)
        return Generado(archivo, {"arranque": arranque, **tiempos})

    def abierto(self) -> bool:
        return self.comfy.proceso is not None and self.comfy.proceso.poll() is None

    async def cancel(self) -> None:
        await self.comfy.cancelar()

    async def unload(self) -> None:
        await self.comfy.cerrar()
