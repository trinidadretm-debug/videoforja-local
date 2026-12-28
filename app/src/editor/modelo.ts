import type { Medio, Transicion } from "../servicio/tipos";

export type TipoPista = "subtitulos" | "texto" | "video" | "sonido" | "musica";
export interface Pista {
  id: number;
  tipo: TipoPista;
  volumen: number;
  muda: boolean;
  oculta: boolean;
  /** Aquí se habla: la música baja mientras suena esta pista. */
  voz: boolean;
  /** Solo en pistas de música: volumen que conserva cuando hay voz. */
  baja: number;
}
export interface Texto {
  contenido: string;
  fuente: "Archivo" | "JetBrains Mono" | "Arial" | "Georgia" | "Impact";
  tamano: number;
  color: string;
  fondo: string | null;
  contorno: boolean;
  negrita: boolean;
  cursiva: boolean;
  alinear: "left" | "center" | "right";
}
/** `inicio`, `dura`, `entra` y `sale` van en fotogramas del proyecto; `desde`, en segundos del archivo original. */
export interface ClipE {
  id: number;
  pista: number;
  inicio: number;
  dura: number;
  medio: number | null;
  desde: number;
  velocidad: number;
  volumen: number;
  mudo: boolean;
  entra: number;
  sale: number;
  /** Con el clip anterior. Dura lo que se solapan. */
  transicion: Transicion;
  recorte: [number, number, number, number];
  giro: number;
  escala: number;
  x: number;
  y: number;
  brillo: number;
  contraste: number;
  saturacion: number;
  opacidad: number;
  texto: Texto | null;
}
/** Nunca se cambia en el sitio: cada edición devuelve otro documento, y deshacer es volver al anterior. */
export interface Documento {
  ancho: number;
  alto: number;
  fps: string;
  pistas: Pista[];
  clips: ClipE[];
  biblioteca: number[];
}
export interface Proyecto {
  id: number;
  nombre: string;
  doc: Documento;
}
export type Medios = Record<number, Medio>;

export const NOMBRES: Record<TipoPista, string> = { subtitulos: "Subtítulos", texto: "Texto", video: "Video", sonido: "Sonido", musica: "Música" };
export const TRANSICIONES: [Transicion, string][] = [["corte", "Corte directo"], ["cruzado", "Fundido cruzado"], ["negro", "Fundido a negro"], ["deslizar", "Deslizar"]];
export const esSonido = (t: TipoPista) => t === "sonido" || t === "musica";
export const esEscrito = (t: TipoPista) => t === "texto" || t === "subtitulos";
export const fin = (c: ClipE) => c.inicio + c.dura;
export const total = (d: Documento) => d.clips.reduce((n, c) => Math.max(n, fin(c)), 0);
export function ritmo(fps: string): number {
  const [a, b = "1"] = fps.split("/");
  return Number(a) / Number(b);
}
export const tipoDe = (d: Documento, c: ClipE) => d.pistas.find((p) => p.id === c.pista)!.tipo;
export const enPista = (d: Documento, pista: number) => d.clips.filter((c) => c.pista === pista).sort((a, b) => a.inicio - b.inicio);
export function anterior(d: Documento, c: ClipE): ClipE | undefined {
  return enPista(d, c.pista).filter((x) => x.inicio < c.inicio).at(-1);
}
/** El siguiente clip, si entra con una transición sobre este. */
export function solapado(d: Documento, c: ClipE): ClipE | undefined {
  return enPista(d, c.pista).find((x) => x.inicio > c.inicio && x.inicio < fin(c) && x.transicion !== "corte");
}
export function nombrePista(d: Documento, p: Pista): string {
  const nombre = (x: Pista) => (x.tipo === "sonido" && x.voz ? "Voz" : NOMBRES[x.tipo]);
  const iguales = d.pistas.filter((x) => nombre(x) === nombre(p));
  return iguales.length > 1 ? `${nombre(p)} ${iguales.length - iguales.indexOf(p)}` : nombre(p);
}
export const nombreClip = (c: ClipE, medios: Medios) => c.texto ? c.texto.contenido.trim() || "Texto vacío" : (medios[c.medio!]?.nombre ?? "Archivo");

export function vacio(): Documento {
  return {
    ancho: 1280, alto: 720, fps: "30", clips: [], biblioteca: [],
    pistas: (["texto", "video", "sonido", "musica"] as const).map((tipo, i) => ({ id: i + 1, tipo, volumen: 1, muda: false, oculta: false, voz: false, baja: 0.3 })),
  };
}
