"""La línea de tiempo que se guarda. Los tiempos van en fotogramas del proyecto; los del archivo original, en segundos."""
from __future__ import annotations

from fractions import Fraction
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

MAX_CLIPS = 4000
Color = Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")]
SONIDO = ("sonido", "musica")
ESCRITO = ("subtitulos", "texto")


class Estricto(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Pista(Estricto):
    id: int = Field(ge=1)
    tipo: Literal["subtitulos", "texto", "video", "sonido", "musica"]
    volumen: float = Field(default=1, ge=0, le=2)
    muda: bool = False
    oculta: bool = False
    voz: bool = False  # aquí se habla: la música baja mientras suena esta pista
    baja: float = Field(default=0.3, ge=0, le=1)  # solo en pistas de música: volumen que conserva cuando hay voz


class Texto(Estricto):
    contenido: str = Field(max_length=500)
    fuente: Literal["Archivo", "JetBrains Mono", "Arial", "Georgia", "Impact"] = "Archivo"
    tamano: float = Field(default=0.08, ge=0.01, le=0.5)  # parte de la altura de la imagen
    color: Color = "#ffffff"
    fondo: Color | None = None
    contorno: bool = True
    negrita: bool = True
    cursiva: bool = False
    alinear: Literal["left", "center", "right"] = "center"


class Clip(Estricto):
    id: int = Field(ge=1)
    pista: int
    inicio: int = Field(ge=0)
    dura: int = Field(ge=1)
    medio: int | None = None
    desde: float = Field(default=0, ge=0)
    velocidad: float = Field(default=1, ge=0.25, le=4)
    volumen: float = Field(default=1, ge=0, le=2)
    mudo: bool = False
    entra: int = Field(default=0, ge=0)
    sale: int = Field(default=0, ge=0)
    transicion: Literal["corte", "cruzado", "negro", "deslizar"] = "corte"  # con el anterior; dura lo que se solapan
    recorte: tuple[float, float, float, float] = (0, 0, 0, 0)  # izquierda, arriba, derecha, abajo
    giro: float = Field(default=0, ge=-180, le=180)
    escala: float = Field(default=1, ge=0.05, le=5)
    x: float = Field(default=0, ge=-2, le=2)
    y: float = Field(default=0, ge=-2, le=2)
    brillo: float = Field(default=1, ge=0, le=2)
    contraste: float = Field(default=1, ge=0, le=2)
    saturacion: float = Field(default=1, ge=0, le=2)
    opacidad: float = Field(default=1, ge=0, le=1)
    texto: Texto | None = None

    @field_validator("recorte")
    @classmethod
    def queda_imagen(cls, r):
        if min(r) < 0 or r[0] + r[2] > 0.95 or r[1] + r[3] > 0.95:
            raise ValueError("recorte")
        return r

    @property
    def fin(self) -> int:
        return self.inicio + self.dura


class Documento(Estricto):
    ancho: int = Field(ge=64, le=4096, multiple_of=2)
    alto: int = Field(ge=64, le=4096, multiple_of=2)
    fps: str = Field(pattern=r"^\d{1,6}(/\d{1,5})?$")
    pistas: list[Pista] = Field(min_length=1, max_length=40)
    clips: list[Clip] = Field(max_length=MAX_CLIPS)
    biblioteca: list[int] = Field(default=[], max_length=1000)  # archivos importados, se usen o no

    @model_validator(mode="after")
    def coherente(self):
        try:
            f = Fraction(self.fps)
        except ZeroDivisionError:
            raise ValueError("fps")
        if not 1 <= f <= 60:
            raise ValueError("fps")
        tipos = {p.id: p.tipo for p in self.pistas}
        if len(tipos) != len(self.pistas) or len({c.id for c in self.clips}) != len(self.clips):
            raise ValueError("identificadores repetidos")
        for c in self.clips:
            if c.pista not in tipos or (tipos[c.pista] in ESCRITO) != (c.texto is not None) or (c.texto is None) == (c.medio is None):
                raise ValueError("clips")
        if self.total / f > 6 * 3600:
            raise ValueError("duración")
        return self

    @property
    def total(self) -> int:
        return max((c.fin for c in self.clips), default=0)

    def medios(self) -> set[int]:
        return {c.medio for c in self.clips if c.medio is not None}
