export type Formato = "16:9" | "9:16" | "1:1";
export type Calidad = "rapida" | "alta";
export type EstadoTrabajo = "en_cola" | "generando" | "interrumpido" | "terminado" | "error" | "cancelado";

export interface Fallo {
  causa: string;
  que_hacer: string;
}

export interface Resultado {
  archivo: string;
  bytes: number;
  semilla: number;
  ancho: number;
  alto: number;
  fotogramas: number;
  segundos?: number;
  verificacion: { avisos?: string[] };
}

export interface Clip {
  id: number;
  indice: number;
  version: number;
  semilla: number;
  estado: "pendiente" | "generando" | "terminado" | "error" | "cancelado";
  resultado: Resultado | null;
  error: Fallo | null;
}

export interface Trabajo {
  id: number;
  orden: number;
  estado: EstadoTrabajo;
  oculto: number;
  motor: string;
  modo: "texto" | "imagen";
  ve: string;
  oye: string;
  dice: string;
  formato: Formato;
  calidad: Calidad;
  ancho: number;
  alto: number;
  duracion: number;
  cambios: string[];
  error: Fallo | null;
  clips: Clip[];
}

export interface Medicion {
  vram_mib?: number | null;
  ram_mib?: number;
  temperatura?: number | null;
  motor_abierto: boolean;
}

export interface Equipo {
  marca: string;
  gpu: string;
  vram_total_mib: number | null;
  ram_total_mib: number;
}

export interface Cola {
  pausada: boolean;
  motivo: "instalando" | "exportando" | "recuperacion" | "manual" | null;
  activo: number | null;
}

export interface Progreso {
  trabajo: number;
  clip: number;
  indice: number;
  clips: number;
  etapa: string;
  paso: number | null;
  de: number | null;
  aviso: Fallo | null;
  inicio: number;
  estimado: number | null;
}

export interface Instalacion {
  motor: string;
  /** «buscar»: reconocer archivos que la persona ya tiene. */
  que: "instalar" | "buscar";
  resumen: { encontrados: string[]; faltan: string[]; distintos: string[] } | null;
  etapa: string;
  paso: number | null;
  de: number | null;
  estado: "en_marcha" | "terminada" | "error" | "cancelada";
  error: Fallo | null;
}

export interface Recuperacion {
  pendiente: boolean;
  trabajos: { id: number }[];
  clips_conservados: number;
  clips_por_repetir: number;
  archivos_incompletos: string[];
}

/** Dónde se guardan los videos nuevos. */
export interface CarpetaVideos {
  ruta: string;
  elegida: boolean;
  disponible: boolean;
}

export interface EstadoServicio {
  equipo: Equipo;
  medicion: Medicion;
  cola: Cola;
  progreso: Progreso | null;
  trabajos: Trabajo[];
  recuperacion: Recuperacion;
  instalacion: Instalacion | null;
  aviso: string | null;
  carpeta: CarpetaVideos;
  exportaciones: Exportacion[];
  avance: Avance | null;
  transcripcion: Transcripcion | null;
  /** Solo en la app: lo que han avisado las copias ligeras desde que se conectó. */
  medios?: Record<number, Medio>;
}

export type Transicion = "corte" | "cruzado" | "negro" | "deslizar";
export type Resolucion = "original" | "480" | "720" | "1080";

export interface PiezaUnion {
  medio: number;
  transicion: Transicion;
  segundos: number;
}

export interface Union {
  elementos: PiezaUnion[];
  formato: "h264" | "h265" | "webm";
  resolucion: Resolucion;
  quitar_repetidos: boolean;
}

export interface Ligera {
  estado: "falta" | "preparando" | "lista" | "error";
  parte?: number;
  error?: Fallo;
  url: string | null;
  /** Segundos del archivo en que suena algo. */
  voz?: [number, number][];
}

export interface Medio {
  id: number;
  nombre: string;
  tipo: "video" | "sonido";
  duracion: number;
  ancho: number | null;
  alto: number | null;
  fps: string | null;
  con_sonido: boolean;
  disponible: boolean;
  url: string | null;
  /** Copia pequeña para la vista previa del editor. */
  ligera?: Ligera;
}

export interface VistaUnion {
  union: Union;
  medios: Medio[];
  plan: { sin_recodificar: boolean; motivos: string[]; ancho: number; alto: number; fps: number; duracion: number; encadenados: number; cruces: number[] } | null;
  fallo: Fallo | null;
}

export interface Exportacion {
  id: number;
  estado: "en_cola" | "exportando" | "guardando" | "terminada" | "error" | "cancelada" | "interrumpida";
  trabajo: number | null;
  destino: string;
  nombre: string;
  oculta: number;
  disponible?: boolean;
  url?: string | null;
  error: Fallo | null;
  resultado: { duracion: number; ancho: number; alto: number; bytes: number; sin_recodificar: boolean; codificador: string | null; segundos: number; notas: string[] } | null;
}

export interface Avance {
  id: number;
  etapa: string;
  parte: number | null;
}

export type Evento =
  | ({ tipo: "estado" } & EstadoServicio)
  | ({ tipo: "medicion" } & Medicion)
  | ({ tipo: "cola" } & Cola)
  | ({ tipo: "progreso" } & Progreso)
  | ({ tipo: "carpeta" } & CarpetaVideos)
  | ({ tipo: "instalacion" } & Instalacion)
  | ({ tipo: "avance" } & Avance)
  | ({ tipo: "transcripcion" } & Transcripcion)
  | { tipo: "medio"; medio: Medio }
  | { tipo: "exportacion"; exportacion: Exportacion; avance: Avance | null }
  | { tipo: "trabajo"; trabajo: Trabajo };

/** Subtítulos automáticos en marcha, o los últimos que se pidieron. */
export interface Transcripcion {
  id: string;
  vuelta: number;
  estado: "en_marcha" | "terminada" | "error" | "cancelada";
  etapa: string;
  parte: number | null;
  error: Fallo | null;
}
/** En segundos del proyecto. */
export interface Subtitulo {
  desde: number;
  hasta: number;
  texto: string;
}

/** Lo que se puede instalar desde Modelos. */
export interface Ficha {
  id: string;
  nombre: string;
  licencias: { nombre: string; licencia: string; bytes: number; origen: string }[];
  limites: string[];
  por_descargar: number;
  faltas: (Fallo & { instalar?: boolean })[];
}
export interface FichaVoz extends Ficha {
  voces: { id: string; nombre: string; citar: string | null }[];
  idiomas: string[];
}
export interface Motor extends Ficha {
  con_sonido: boolean;
  con_imagen_inicial: boolean;
  habla_espanol: boolean;
  segundos_por_clip: number;
  fps: number;
  tamanos: { formato: Formato; calidad: Calidad; ancho: number; alto: number }[];
}

export interface Estimacion {
  medido: boolean;
  clips: number;
  ancho: number;
  alto: number;
  segundos?: number;
  vram_mib?: number | null;
  ram_mib?: number | null;
  muestras?: number;
}

export interface FilaMedicion {
  formato: Formato;
  calidad: Calidad;
  ancho: number;
  alto: number;
  con_imagen: boolean;
  medido: { segundos_por_clip: number; muestras: number; vram_mib: number | null; ram_mib: number } | null;
}
