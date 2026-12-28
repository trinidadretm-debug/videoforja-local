/** Lo que depende de la ventana de escritorio. */
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open, save } from "@tauri-apps/plugin-dialog";
import type { Conexion } from "./cliente";

export const conectar = () => invoke<Conexion>("conectar");
export const mostrarClip = (archivo: string) => invoke<void>("mostrar_clip", { archivo });
export const mostrarExportado = (ruta: string) => invoke<void>("mostrar_exportado", { ruta });
export const mostrarRegistro = () => invoke<void>("mostrar_registro");
export const abrirManual = () => invoke<void>("abrir_manual");
export const cerrarVentana = () => getCurrentWindow().destroy();

export function elegirImagen(): Promise<string | null> {
  return open({
    title: "Elegir la imagen inicial",
    multiple: false,
    directory: false,
    filters: [{ name: "Imágenes", extensions: ["png", "jpg", "jpeg", "webp"] }],
  });
}

export const elegirCarpeta = (title: string): Promise<string | null> => open({ title, multiple: false, directory: true });

export function elegirVideos(): Promise<string[] | null> {
  return open({ title: "Añadir videos", multiple: true, directory: false, filters: [{ name: "Videos", extensions: ["mp4", "m4v", "mov", "mkv", "webm", "avi"] }] });
}

export function elegirArchivos(): Promise<string[] | null> {
  return open({
    title: "Importar archivos", multiple: true, directory: false,
    filters: [{ name: "Videos y sonidos", extensions: ["mp4", "m4v", "mov", "mkv", "webm", "avi", "mp3", "wav", "m4a", "aac", "flac", "ogg", "opus"] }],
  });
}

export function elegirDestino(extension: "mp4" | "webm"): Promise<string | null> {
  return save({ title: "Guardar el video", defaultPath: `Mi video.${extension}`, filters: [{ name: extension === "mp4" ? "Video MP4" : "Video WebM", extensions: [extension] }] });
}

const SRT = [{ name: "Subtítulos SRT", extensions: ["srt"] }];
export const elegirSrt = (): Promise<string | null> => open({ title: "Importar subtítulos", multiple: false, directory: false, filters: SRT });
export const elegirDestinoSrt = (nombre: string): Promise<string | null> => save({ title: "Guardar los subtítulos", defaultPath: `${nombre.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "").trim() || "Subtítulos"}.srt`, filters: SRT });

function quitarLuego(registro: Promise<() => void>): () => void {
  return () => void registro.then((quitar) => quitar());
}

export function alArrastrar(encima: (si: boolean) => void, soltar: (rutas: string[]) => void): () => void {
  return quitarLuego(
    getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === "enter") encima(true);
      else if (payload.type === "leave") encima(false);
      else if (payload.type === "drop") {
        encima(false);
        soltar(payload.paths);
      }
    }),
  );
}

/** `hayQueAvisar` decide si el cierre se detiene para preguntar. */
export function alPedirCierre(hayQueAvisar: () => boolean): () => void {
  return quitarLuego(
    getCurrentWindow().onCloseRequested((e) => {
      if (hayQueAvisar()) e.preventDefault();
    }),
  );
}
