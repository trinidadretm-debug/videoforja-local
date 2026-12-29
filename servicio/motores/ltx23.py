"""LTX-2.3 destilado de Lightricks: 5 s con sonido y diálogo, desde texto o desde una imagen inicial."""
from __future__ import annotations

from ..habla import en_espanol
from ..rutas import RAIZ
from .base import Peticion
from .con_comfy import ConComfy

PESOS, TEXTO = "ltx-2.3-22b-distilled-fp8.safetensors", "gemma_3_12B_it_fp4_mixed.safetensors"
PASOS = "1.0, 0.99375, 0.9875, 0.98125, 0.975, 0.909375, 0.725, 0.421875, 0.0"  # los del flujo oficial destilado
ETAPAS = dict(modelo="Cargando el modelo", clip="Cargando el texto", vae_audio="Preparando el sonido", positivo="Leyendo la descripción",
              foto="Leyendo la imagen inicial", con_foto="Leyendo la imagen inicial", muestreo="Generando",
              imagenes="Creando los fotogramas", audio="Creando el sonido", guardar="Guardando el clip")


def texto(p: Peticion) -> str:
    """Un solo texto: escena, diálogo entre comillas con su idioma y acento, y sonidos."""
    partes = [p.ve]
    if p.dice:
        dicho = p.dice.replace('"', "")
        idioma = "in natural Latin American Spanish with a neutral Mexican accent" if en_espanol(p.dice) else "clearly, in the language of the words"
        partes.append(f'The person speaks {idioma}, saying: "{dicho}"')
    if p.oye:
        partes.append(f"Sounds: {p.oye}")
    return " ".join(partes)


def flujo(p: Peticion, mosaico: int, prefijo: str, imagen: str | None = None) -> dict:
    n = lambda tipo, **e: {"class_type": tipo, "inputs": e}
    g = {
        "clip": n("LTXAVTextEncoderLoader", text_encoder=TEXTO, ckpt_name=PESOS, device="default"),
        "positivo": n("CLIPTextEncode", clip=["clip", 0], text=texto(p)),
        "negativo": n("ConditioningZeroOut", conditioning=["positivo", 0]),
        "ritmo": n("LTXVConditioning", positive=["positivo", 0], negative=["negativo", 0], frame_rate=24.0),
        "modelo": n("CheckpointLoaderSimple", ckpt_name=PESOS),
        "vae_audio": n("LTXVAudioVAELoader", ckpt_name=PESOS),
        "vacio": n("EmptyLTXVLatentVideo", width=p.ancho, height=p.alto, length=p.fotogramas, batch_size=1),
        "silencio": n("LTXVEmptyLatentAudio", audio_vae=["vae_audio", 0], frames_number=p.fotogramas, frame_rate=24, batch_size=1),
        "juntos": n("LTXVConcatAVLatent", video_latent=["vacio", 0], audio_latent=["silencio", 0]),
        "ruido": n("RandomNoise", noise_seed=p.semilla),
        "guia": n("CFGGuider", model=["modelo", 0], positive=["ritmo", 0], negative=["ritmo", 1], cfg=1.0),
        "metodo": n("KSamplerSelect", sampler_name="euler"),
        "pasos": n("ManualSigmas", sigmas=PASOS),
        "muestreo": n("SamplerCustomAdvanced", noise=["ruido", 0], guider=["guia", 0], sampler=["metodo", 0], sigmas=["pasos", 0],
                      latent_image=["juntos", 0]),
        "separados": n("LTXVSeparateAVLatent", av_latent=["muestreo", 0]),
        "imagenes": n("VAEDecodeTiled", samples=["separados", 0], vae=["modelo", 2], tile_size=2 * mosaico, overlap=64,
                      temporal_size=64, temporal_overlap=8),
        "audio": n("LTXVAudioVAEDecode", samples=["separados", 1], audio_vae=["vae_audio", 0]),
        "video": n("CreateVideo", images=["imagenes", 0], audio=["audio", 0], fps=24.0),
        "guardar": n("SaveVideo", video=["video", 0], filename_prefix=prefijo, format="mp4", **{"format.codec": "h264"}),
    }
    if imagen:
        g["foto"] = n("LoadImage", image=imagen)
        g["escala"] = n("ImageScale", image=["foto", 0], upscale_method="lanczos", width=p.ancho, height=p.alto, crop="center")
        g["ajuste"] = n("LTXVPreprocess", image=["escala", 0], img_compression=18)
        g["con_foto"] = n("LTXVImgToVideoInplace", vae=["modelo", 2], image=["ajuste", 0], latent=["vacio", 0], strength=1.0, bypass=False)
        g["juntos"]["inputs"]["video_latent"] = ["con_foto", 0]
    return g


class Ltx23(ConComfy):
    id = "ltx-2.3-destilado"
    nombre = "LTX-2.3"
    fps = 24.0
    fotogramas_por_clip = 121
    vram_libre_mib = 6400
    con_sonido = True
    con_imagen_inicial = True
    habla_espanol = True
    multiplo = 32
    manifiesto = RAIZ / "manifiestos" / "ltx23.json"
    etapas = ETAPAS
    # Con memoria fija gana hasta 21 s por clip, pero usa 15 GB más de RAM y Windows a veces no puede leer el modelo (error 1450).
    argumentos = ("--disable-pinned-memory",)
    flujo = staticmethod(flujo)
    tamanos = {("1:1", "rapida"): (576, 576), ("16:9", "rapida"): (768, 448), ("9:16", "rapida"): (448, 768),
               ("1:1", "alta"): (736, 736), ("16:9", "alta"): (960, 544), ("9:16", "alta"): (544, 960)}

    def limites(self) -> list[str]:
        return ["Uso comercial permitido a personas y empresas que ingresen menos de 10 millones de dólares al año; las demás necesitan una licencia de Lightricks.",
                "No se puede usar para engañar ni para imitar a personas reales sin su permiso. Lee la licencia completa en github.com/Lightricks/LTX-2."]
