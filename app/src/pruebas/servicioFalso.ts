/** Servicio de mentira para probar las pantallas: responde a fetch y envía eventos por WebSocket. */
import { act } from "@testing-library/react";
import { vi } from "vitest";
import type { EstadoServicio, Evento, Motor, Trabajo } from "../servicio/tipos";

export const motor: Motor = {
  id: "k", nombre: "Kandinsky", con_sonido: true, con_imagen_inicial: true, habla_espanol: false, segundos_por_clip: 5.042, fps: 24, faltas: [], por_descargar: 6.4e9, limites: ["Solo uso no comercial."],
  licencias: [{ nombre: "Pesos", licencia: "MIT", bytes: 6.4e9, origen: "huggingface.co/x" }],
  tamanos: (["16:9", "9:16", "1:1"] as const).flatMap((formato) => [
    { formato, calidad: "rapida" as const, ancho: 768, alto: 432 },
    { formato, calidad: "alta" as const, ancho: 864, alto: 480 },
  ]),
};

export function trabajo(id: number, estado: Trabajo["estado"], hechos = 0, total = 1, extra: Partial<Trabajo> = {}): Trabajo {
  return {
    id, orden: id, estado, oculto: 0, motor: "k", modo: "texto", ve: `video ${id}`, oye: "", dice: "", formato: "16:9", calidad: "rapida", ancho: 768, alto: 432,
    duracion: 5 * total, cambios: [], error: null, ...extra,
    clips: Array.from({ length: total }, (_, i) => ({
      id: id * 100 + i, indice: i, version: 1, semilla: 7, estado: i < hechos ? "terminado" : "pendiente", error: null,
      resultado: i < hechos ? { archivo: `${id}/${i}.mp4`, bytes: 1, semilla: 7, ancho: 768, alto: 432, fotogramas: 121, segundos: 203, verificacion: { avisos: [] } } : null,
    })),
  };
}

export const estadoBase = (): EstadoServicio => ({
  equipo: { marca: "NVIDIA", gpu: "RTX 3070 Ti", vram_total_mib: 8192, ram_total_mib: 49152 },
  medicion: { vram_mib: 1024, ram_mib: 20480, temperatura: 50, motor_abierto: false },
  cola: { pausada: false, motivo: null, activo: null }, progreso: null, trabajos: [], instalacion: null, aviso: null, carpeta: { ruta: "C:\\VideoForja\\datos\\exportados", elegida: false, disponible: true }, exportaciones: [], avance: null, transcripcion: null,
  recuperacion: { pendiente: false, trabajos: [], clips_conservados: 0, clips_por_repetir: 0, archivos_incompletos: [] },
});

export function montarServicio(estado: EstadoServicio, motores: Motor[] = [motor]) {
  const pedidos: { metodo: string; ruta: string; cuerpo: any }[] = [];
  const respuestas: Record<string, (cuerpo: any) => unknown> = {
    "GET /motores": () => motores,
    "GET /estimacion": () => ({ medido: false, clips: 1, ancho: 768, alto: 432 }),
    "GET /motores/k/mediciones": () =>
      motor.tamanos.flatMap((t) => [false, true].map((con_imagen) => ({ ...t, con_imagen, medido: null }))),
  };
  const sockets: Enchufe[] = [];
  class Enchufe {
    onopen?: () => void;
    onmessage?: (m: { data: string }) => void;
    onclose?: () => void;
    constructor() {
      sockets.push(this);
      queueMicrotask(() => this.onopen?.());
    }
    send() {
      this.onmessage?.({ data: JSON.stringify({ tipo: "estado", ...estado }) });
    }
    close() {}
  }
  vi.stubGlobal("WebSocket", Enchufe);
  vi.stubGlobal("fetch", async (url: string, o: RequestInit) => {
    const ruta = url.replace(/^.*\/api/, "").replace(/\?.*/, "");
    const cuerpo = o.body ? JSON.parse(String(o.body)) : undefined;
    pedidos.push({ metodo: o.method!, ruta, cuerpo });
    const f = respuestas[`${o.method} ${ruta}`];
    if (!f) return new Response("x");
    const r = f(cuerpo);
    if (o.method === "POST" && r && typeof r === "object" && "clips" in r)
      act(() => sockets.at(-1)!.onmessage!({ data: JSON.stringify({ tipo: "trabajo", trabajo: r }) }));
    return r instanceof Response ? r : new Response(JSON.stringify(r));
  });
  return {
    pedidos, respuestas, sockets,
    evento: (e: Evento) => sockets.at(-1)!.onmessage!({ data: JSON.stringify(e) }),
    cortar: () => sockets.at(-1)!.onclose!(),
  };
}
