import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { beforeEach, expect, test, vi } from "vitest";
import { App } from "../App";
import { ProveedorServicio } from "../servicio/estado";
import type { EstadoServicio, Exportacion, Medio, Union, VistaUnion } from "../servicio/tipos";
import { estadoBase, montarServicio, trabajo } from "./servicioFalso";

const p = vi.hoisted(() => ({
  conectar: vi.fn(), elegirVideos: vi.fn(), elegirDestino: vi.fn(), mostrarExportado: vi.fn(async () => {}), cerrarVentana: vi.fn(async () => {}),
  soltar: null as null | ((r: string[]) => void), avisarCierre: null as null | (() => boolean),
}));
vi.mock("../servicio/plataforma", () => ({
  ...p, elegirImagen: vi.fn(), mostrarClip: vi.fn(), mostrarRegistro: vi.fn(),
  alArrastrar: (_: unknown, soltar: (r: string[]) => void) => ((p.soltar = soltar), () => {}),
  alPedirCierre: (f: () => boolean) => ((p.avisarCierre = f), () => {}),
}));
beforeEach(() => {
  vi.clearAllMocks();
  p.conectar.mockResolvedValue({ puerto: 1, token: "t" });
});

const medio = (id: number, extra: Partial<Medio> = {}): Medio => ({ id, nombre: `v${id}.mp4`, tipo: "video", fps: "24", duracion: 5, ancho: 768, alto: 432, con_sonido: true, disponible: true, url: `/ver/${id}`, ...extra });
const exportacion = (id: number, estado: Exportacion["estado"], extra: Partial<Exportacion> = {}): Exportacion => ({
  id, estado, trabajo: null, destino: `C:\\v\\sale${id}.mp4`, nombre: `sale${id}.mp4`, oculta: 0, error: null, resultado: null, ...extra,
});
const hecho = { duracion: 10, ancho: 768, alto: 432, bytes: 5e6, sin_recodificar: true, codificador: null, segundos: 2, notas: [] };

/** Guarda la lista como lo hace el servicio y calcula un plan mínimo. */
async function abrir(ids: number[] = [], estado: EstadoServicio = estadoBase(), medios: Medio[] = [1, 2, 3].map((i) => medio(i))) {
  const s = montarServicio(estado);
  let union: Union = { formato: "h264", resolucion: "original", quitar_repetidos: false, elementos: ids.map((m) => ({ medio: m, transicion: "corte", segundos: 0.5 })) };
  const vista = (): VistaUnion => ({
    union, medios: medios.filter((m) => union.elementos.some((e) => e.medio === m.id)), fallo: null,
    plan: union.elementos.length
      ? { sin_recodificar: union.elementos.every((e) => e.transicion === "corte"), motivos: ["Hay transiciones."], ancho: 768, alto: 432, fps: 23.976, duracion: 5 * union.elementos.length, encadenados: 1, cruces: [] }
      : null,
  });
  s.respuestas["GET /union"] = vista;
  s.respuestas["POST /union"] = (c) => ((union = c), vista());
  s.respuestas["POST /medios"] = () => ({ medios: [medios[1], medios[2]], fallos: [{ causa: "No se pudo leer «roto.mp4».", que_hacer: "Elige otro video." }] });
  for (const x of ["cancelar", "reintentar"]) s.respuestas[`POST /exportaciones/1/${x}`] = () => exportacion(1, "en_cola");
  s.respuestas["POST /exportaciones"] = () => exportacion(1, "en_cola");
  render(<ProveedorServicio><App /></ProveedorServicio>);
  const u = userEvent.setup();
  await u.click(await screen.findByRole("button", { name: "Unir y editar" }));
  await screen.findByRole("heading", { name: "Unir videos" });
  if (ids.length) await screen.findAllByRole("button", { name: /^Subir/ });
  return { ...s, u, union: () => union, orden: () => union.elementos.map((e) => e.medio) };
}
const boton = (name: string | RegExp) => screen.getByRole("button", { name });
const enviado = (s: { pedidos: { metodo: string; ruta: string; cuerpo: any }[] }, ruta: string) => s.pedidos.filter((x) => x.metodo === "POST" && x.ruta === ruta).at(-1)?.cuerpo;

test("añade varios videos a la vez, explica los que fallan y también acepta los que se sueltan", async () => {
  const s = await abrir();
  expect((boton("Unir y exportar") as HTMLButtonElement).disabled).toBe(true);
  p.elegirVideos.mockResolvedValue(["C:\\a.mp4", "C:\\b.mov", "C:\\roto.mp4"]);
  await s.u.click(boton("Añadir videos"));
  expect(await screen.findByText("No se pudo leer «roto.mp4».")).toBeTruthy();
  await waitFor(() => expect(s.orden()).toEqual([2, 3]));
  expect(enviado(s, "/medios")).toEqual({ rutas: ["C:\\a.mp4", "C:\\b.mov", "C:\\roto.mp4"] });
  expect(screen.getByText("No se pudo leer «roto.mp4».")).toBeTruthy(); // guardar la lista no borra el aviso
  act(() => p.soltar!(["C:\\c.mkv"]));
  await waitFor(() => expect(s.orden()).toEqual([2, 3, 2, 3]));
});

test("reordena con botones, quita y deshace, y guarda cada cambio", async () => {
  const s = await abrir([1, 2, 3]);
  expect((boton("Subir v1.mp4") as HTMLButtonElement).disabled).toBe(true);
  await s.u.click(boton("Bajar v1.mp4"));
  await waitFor(() => expect(s.orden()).toEqual([2, 1, 3]));
  expect(screen.getByText("v1.mp4: ahora en la posición 2 de 3.")).toBeTruthy();
  await s.u.click(boton("Quitar v1.mp4"));
  await waitFor(() => expect(s.orden()).toEqual([2, 3]));
  await s.u.click(boton("Deshacer"));
  await waitFor(() => expect(s.orden()).toEqual([2, 1, 3]));
  await s.u.click(boton("Vaciar la lista"));
  await waitFor(() => expect(s.orden()).toEqual([]));
  expect(screen.getByText(/Arrastra aquí tus videos/)).toBeTruthy();
});

test("transiciones, formato y resolución llegan a la exportación", async () => {
  const s = await abrir([1, 2, 3]);
  expect(await screen.findByText(/se copia sin recodificar/)).toBeTruthy();
  await s.u.selectOptions(screen.getByRole("combobox", { name: "Transición entre todos" }), "cruzado");
  await s.u.selectOptions(screen.getByRole("combobox", { name: "Transición entre el 2 y el 3" }), "negro");
  await s.u.selectOptions(screen.getByRole("combobox", { name: "Duración de la transición 2" }), "1");
  await s.u.selectOptions(screen.getByRole("combobox", { name: "Formato" }), "webm");
  await s.u.click(screen.getByRole("radio", { name: "720p" }));
  await s.u.click(screen.getByRole("checkbox", { name: /Suavizar el paso/ }));
  expect(await screen.findByText(/Se recodifica\. Hay transiciones/)).toBeTruthy();
  expect(screen.getByText(/23,976 fps/)).toBeTruthy();
  p.elegirDestino.mockResolvedValue(null);
  await s.u.click(boton("Guardar como…"));
  expect(enviado(s, "/exportaciones")).toBeUndefined();
  p.elegirDestino.mockResolvedValue("D:\\mío.webm");
  await s.u.click(boton("Guardar como…"));
  await waitFor(() => expect(enviado(s, "/exportaciones")).toMatchObject({ destino: "D:\\mío.webm", reemplazar: true }));
  expect(p.elegirDestino).toHaveBeenLastCalledWith("webm");
  await s.u.click(boton("Unir y exportar"));
  await waitFor(() => expect(enviado(s, "/exportaciones")).toMatchObject({ destino: null, reemplazar: false }));
  const u = enviado(s, "/exportaciones").union;
  expect(u).toMatchObject({ formato: "webm", resolucion: "720", quitar_repetidos: true });
  expect(u.elementos.slice(0, 2)).toEqual([{ medio: 1, transicion: "cruzado", segundos: 0.5 }, { medio: 2, transicion: "negro", segundos: 1 }]);
});

test("la exportación avanza en vivo, se cancela, se reintenta y se ve al terminar", async () => {
  const s = await abrir([1, 2]);
  act(() => s.evento({ tipo: "exportacion", exportacion: exportacion(1, "exportando"), avance: null }));
  act(() => s.evento({ tipo: "avance", id: 1, etapa: "Exportando con la GPU NVIDIA", parte: 0.426 }));
  expect(screen.getByRole("progressbar", { name: "Exportando sale1.mp4" }).getAttribute("aria-valuenow")).toBe("43");
  expect(p.avisarCierre!()).toBe(true);
  await s.u.click(await screen.findByRole("button", { name: "Seguir aquí" }));
  await s.u.click(boton("Cancelar sale1.mp4"));
  expect(s.pedidos.at(-1)!.ruta).toBe("/exportaciones/1/cancelar");
  act(() => s.evento({ tipo: "exportacion", exportacion: exportacion(1, "error", { error: { causa: "Se llenó el disco.", que_hacer: "Libera espacio." } }), avance: null }));
  expect(screen.getByRole("alert").textContent).toBe("Se llenó el disco. Libera espacio.");
  expect(p.avisarCierre!()).toBe(false);
  await s.u.click(boton("Reintentar sale1.mp4"));
  expect(s.pedidos.at(-1)!.ruta).toBe("/exportaciones/1/reintentar");
  act(() => s.evento({ tipo: "exportacion", exportacion: exportacion(1, "terminada", { resultado: { ...hecho, notas: ["Se usó el procesador."] }, disponible: true, url: "/ver/z" }), avance: null }));
  expect(screen.getByText(/Imagen sin recodificar, en 2 s/)).toBeTruthy();
  expect(screen.getByText("Se usó el procesador.")).toBeTruthy();
  await s.u.click(boton("Ver sale1.mp4"));
  expect(screen.getByLabelText("Video: sale1.mp4").getAttribute("src")).toBe("http://127.0.0.1:1/ver/z");
  await s.u.click(boton("Mostrar en la carpeta: sale1.mp4"));
  expect(p.mostrarExportado).toHaveBeenCalledWith("C:\\v\\sale1.mp4");
  act(() => s.evento({ tipo: "exportacion", exportacion: exportacion(1, "terminada", { oculta: 1 }), avance: null }));
  expect(screen.queryByRole("heading", { name: "Exportaciones" })).toBeNull();
});

test("un archivo que ya no está se señala y no se puede reproducir", async () => {
  await abrir([1, 2], estadoBase(), [medio(1, { disponible: false, url: null }), medio(2)]);
  expect(screen.getByText(/El archivo cambió o ya no está/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Ver v1.mp4" })).toBeNull();
});

test("Crear enseña el video completo y lleva los clips a Unir sin borrar la lista", async () => {
  const e = estadoBase();
  e.trabajos = [trabajo(4, "terminado", 2, 2)];
  e.exportaciones = [exportacion(7, "terminada", { trabajo: 4, resultado: hecho, disponible: true, url: "/ver/z" })];
  const s = await abrir([1], e);
  await s.u.click(boton("Crear"));
  expect(screen.getByText(/Video completo de 10 s: sale7.mp4/)).toBeTruthy();
  await s.u.click(boton("Llevar a Unir"));
  await waitFor(() => expect(s.orden()).toEqual([1, 2, 3]));
  expect(enviado(s, "/medios")).toEqual({ clips: [400, 401] });
  expect(await screen.findByRole("heading", { name: "Unir videos" })).toBeTruthy();
});

test("accesibilidad de Unir", async () => {
  const e = estadoBase();
  e.exportaciones = [exportacion(1, "terminada", { resultado: hecho, disponible: true, url: "/ver/z" }), exportacion(2, "interrumpida"), exportacion(3, "exportando")];
  const s = await abrir([1, 2, 1], e);
  await s.u.click(within(screen.getByRole("region", { name: "Videos en orden" })).getAllByRole("button", { name: "Ver v1.mp4" })[0]!);
  const r = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
  expect(r.violations.map((x) => `${x.id}: ${x.nodes.map((n) => n.html)}`)).toEqual([]);
});
