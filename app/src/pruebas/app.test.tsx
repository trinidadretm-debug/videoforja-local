import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { beforeEach, expect, test, vi } from "vitest";
import { App } from "../App";
import { ProveedorServicio, reducir } from "../servicio/estado";
import type { EstadoServicio, Motor } from "../servicio/tipos";
import { estadoBase, montarServicio, motor, trabajo } from "./servicioFalso";

const p = vi.hoisted(() => ({
  conectar: vi.fn(), elegirCarpeta: vi.fn(), elegirImagen: vi.fn(), mostrarClip: vi.fn(async () => {}), mostrarRegistro: vi.fn(async () => {}), cerrarVentana: vi.fn(async () => {}),
  soltar: null as null | ((r: string[]) => void), avisarCierre: null as null | (() => boolean),
}));
vi.mock("../servicio/plataforma", () => ({
  ...p,
  alArrastrar: (_: unknown, soltar: (r: string[]) => void) => ((p.soltar = soltar), () => {}),
  alPedirCierre: (f: () => boolean) => ((p.avisarCierre = f), () => {}),
}));
beforeEach(() => {
  vi.clearAllMocks();
  p.conectar.mockResolvedValue({ puerto: 1, token: "t" });
});

async function abrir(estado: EstadoServicio = estadoBase(), motores?: Motor[]) {
  const s = montarServicio(estado, motores);
  render(<ProveedorServicio><App /></ProveedorServicio>);
  await screen.findByRole("heading", { name: "Crear video con sonido" });
  await screen.findByRole("option", { name: /Kandinsky/ });
  return { ...s, u: userEvent.setup() };
}
const boton = (name: string | RegExp) => screen.getByRole("button", { name });
const pedido = (s: { pedidos: { metodo: string; ruta: string; cuerpo: any }[] }, ruta: string) => s.pedidos.find((x) => x.metodo === "POST" && x.ruta === ruta);

test("con un modelo que habla español no avisa del idioma", async () => {
  const s = await abrir(undefined, [{ ...motor, habla_espanol: true }]);
  await s.u.type(screen.getByRole("textbox", { name: /Qué dicen/ }), "Hola, qué tal");
  expect(screen.queryByText(/solo habla bien en inglés/)).toBeNull();
  expect(screen.getByText(/en español o en inglés/)).toBeTruthy();
});

test("genera un video con los ajustes elegidos y conserva el borrador", async () => {
  const s = await abrir();
  s.respuestas["POST /trabajos"] = () => trabajo(1, "en_cola", 0, 3);
  await s.u.click(boton("Generar video"));
  expect(screen.getByText("Describe qué se ve en el video.")).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: /Qué se ve/ }));
  await s.u.type(screen.getByRole("textbox", { name: /Qué se ve/ }), "un faro");
  await s.u.type(screen.getByRole("textbox", { name: /Qué se oye/ }), "olas");
  await s.u.type(screen.getByRole("textbox", { name: /Qué se oye/ }), " y un niño hablando");
  expect(screen.getByText(/puede usar otro idioma/)).toBeTruthy();
  await s.u.type(screen.getByRole("textbox", { name: /Qué dicen/ }), "one two three four five six seven eight nine ten eleven twelve thirteen fourteen");
  expect(screen.queryByText(/puede usar otro idioma/)).toBeNull();
  expect(screen.getByText(/Son 14 palabras/)).toBeTruthy();
  await s.u.clear(screen.getByRole("textbox", { name: /Qué dicen/ }));
  await s.u.type(screen.getByRole("textbox", { name: /Qué dicen/ }), "Hola, qué tal");
  expect(screen.getByText(/solo habla bien en inglés/)).toBeTruthy();
  await s.u.clear(screen.getByRole("textbox", { name: /Qué dicen/ }));
  await s.u.type(screen.getByRole("textbox", { name: /Qué dicen/ }), "Hello!");
  await s.u.click(screen.getByRole("radio", { name: "15 s" }));
  expect(screen.getByText(/En 15 s caben unas 39/)).toBeTruthy();
  expect(screen.getByText(/Son 3 clips y hay 1 frase/)).toBeTruthy();
  expect(screen.getByText(/Se generan 3 clips de 5 s/)).toBeTruthy();
  await s.u.click(screen.getByRole("radio", { name: "9:16" }));
  await s.u.click(screen.getByRole("radio", { name: /Alta/ }));
  await s.u.type(screen.getByRole("textbox", { name: /Semilla/ }), "12x");
  await s.u.keyboard("{Control>}{Enter}{/Control}");
  expect(screen.getByText(/número entero/)).toBeTruthy();
  expect(pedido(s, "/trabajos")).toBeUndefined();
  await s.u.keyboard("{Backspace}{Control>}{Enter}{/Control}");
  expect(await screen.findByText("Video añadido a la cola.")).toBeTruthy();
  expect(pedido(s, "/trabajos")!.cuerpo).toEqual({ motor: "k", ve: "un faro", oye: "olas y un niño hablando", dice: "Hello!", formato: "9:16", calidad: "alta", duracion: 15, semilla: 12, imagen_id: null });
  expect(boton("Cancelar: video 1")).toBeTruthy();
  expect(JSON.parse(localStorage.getItem("borrador")!).ve).toBe("un faro");
});

test("imagen inicial: se elige, se arrastra y un fallo se explica", async () => {
  const s = await abrir();
  await s.u.click(screen.getByRole("radio", { name: "Desde imagen" }));
  await s.u.type(screen.getByRole("textbox", { name: /Qué se ve/ }), "x");
  await s.u.click(boton("Generar video"));
  expect(screen.getByText(/Elige una imagen inicial/)).toBeTruthy();
  p.elegirImagen.mockResolvedValue("C:\\mala.png");
  s.respuestas["POST /imagenes"] = () => new Response(JSON.stringify({ causa: "El archivo no es una imagen válida.", que_hacer: "Elige otra." }), { status: 400 });
  await s.u.click(boton(/elige un archivo/));
  expect(await screen.findByText("El archivo no es una imagen válida.")).toBeTruthy();
  s.respuestas["POST /imagenes"] = () => ({ id: "abc.png" });
  act(() => p.soltar!(["C:\\buena.png"]));
  expect(await screen.findByAltText("Imagen inicial elegida")).toBeTruthy();
  s.respuestas["POST /trabajos"] = () => trabajo(1, "en_cola");
  await s.u.click(boton("Generar video"));
  await waitFor(() => expect(pedido(s, "/trabajos")!.cuerpo.imagen_id).toBe("abc.png"));
});

test("la cola muestra el avance, los cambios por falta de VRAM y las acciones", async () => {
  const e = estadoBase();
  e.trabajos = [trabajo(1, "generando", 1, 3, { cambios: ["Faltó VRAM: se pasó más parte del modelo a la RAM."] }), trabajo(2, "en_cola"), trabajo(3, "error", 0, 1, { error: { causa: "Falló.", que_hacer: "Pulsa Reintentar." } })];
  const s = await abrir(e);
  act(() => s.evento({ tipo: "progreso", trabajo: 1, clip: 101, indice: 1, clips: 3, etapa: "Generando", paso: 6, de: 10, aviso: { causa: "Otros programas ya usan 5,0 GB de VRAM.", que_hacer: "Ciérralos." }, inicio: Date.now() / 1000 - 83, estimado: 203 }));
  expect(screen.getByText(/Clip 2 de 3\. Generando, paso 6 de 10/)).toBeTruthy();
  expect(screen.getByText(/^1:2[23]$/)).toBeTruthy();
  expect(screen.getByText(/suele tardar 3 min 23 s/)).toBeTruthy();
  expect(screen.getByRole("progressbar", { name: /Generando/ }).getAttribute("aria-valuenow")).toBe("60");
  expect(screen.getByText(/Otros programas ya usan/)).toBeTruthy();
  expect(screen.getByText(/se pasó más parte del modelo/)).toBeTruthy();
  s.respuestas["POST /trabajos/3/reintentar"] = () => trabajo(3, "en_cola");
  await s.u.click(boton("Reintentar: video 3"));
  await waitFor(() => expect(boton("Cancelar: video 3")).toBeTruthy());
  s.respuestas["POST /trabajos/2/cancelar"] = () => trabajo(2, "cancelado");
  await s.u.click(boton("Cancelar: video 2"));
  s.respuestas["POST /trabajos/2/quitar"] = () => trabajo(2, "cancelado", 0, 1, { oculto: 1 });
  await s.u.click(await screen.findByRole("button", { name: "Quitar de la lista: video 2" }));
  await waitFor(() => expect(screen.queryByRole("heading", { name: "video 2" })).toBeNull());
  s.respuestas["POST /trabajos/2/restaurar"] = () => trabajo(2, "cancelado");
  await s.u.click(boton("Deshacer"));
  expect(await screen.findByRole("heading", { name: "video 2" })).toBeTruthy();
});

test("regenerar un clip intermedio pregunta por los siguientes", async () => {
  const e = estadoBase();
  e.trabajos = [trabajo(1, "terminado", 3, 3)];
  const s = await abrir(e);
  await s.u.click(boton("Clip 2"));
  s.respuestas["POST /clips/101/regenerar"] = () => trabajo(1, "en_cola", 3, 3);
  await s.u.click(boton("Regenerar este clip"));
  await s.u.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Este y los siguientes" }));
  await waitFor(() => expect(pedido(s, "/clips/101/regenerar")!.cuerpo).toEqual({ siguientes: true }));
  await waitFor(() => expect((boton("Regenerar este clip") as HTMLButtonElement).disabled).toBe(true));
  await s.u.click(boton("Mostrar en la carpeta"));
  expect(p.mostrarClip).toHaveBeenCalledWith("1/1.mp4");
});

test("tras un cierre forzado ofrece continuar", async () => {
  const e = estadoBase();
  e.trabajos = [trabajo(1, "interrumpido", 1, 3)];
  e.cola = { pausada: true, motivo: "recuperacion", activo: null };
  e.recuperacion = { pendiente: true, trabajos: [{ id: 1 }], clips_conservados: 1, clips_por_repetir: 2, archivos_incompletos: [] };
  const s = await abrir(e);
  expect(screen.getByText(/1 clip terminado se conserva\. Faltan 2 clips\./)).toBeTruthy();
  s.respuestas["POST /recuperacion"] = () => ({});
  await s.u.click(boton("Continuar"));
  expect(pedido(s, "/recuperacion")!.cuerpo).toEqual({ accion: "continuar" });
  act(() => s.evento({ tipo: "cola", pausada: false, motivo: null, activo: 1 }));
  expect(screen.queryByRole("button", { name: "Continuar" })).toBeNull();
});

test("Modelos: no instala sin aceptar las licencias y muestra la descarga", async () => {
  const s = await abrir(estadoBase(), [{ ...motor, faltas: [{ causa: "No está instalado.", que_hacer: "Instálalo.", instalar: true }] }]);
  await s.u.click(boton("Ir a Modelos"));
  expect(within(screen.getByRole("region", { name: "Mediciones en este equipo" })).getAllByText("Sin medir")).toHaveLength(12);
  expect((boton("Medir Rápida, 16:9") as HTMLButtonElement).disabled).toBe(true);
  await s.u.click(boton("Instalar"));
  const d = within(screen.getByRole("dialog"));
  expect(d.getByText("Solo uso no comercial.")).toBeTruthy();
  const ir = d.getByRole("button", { name: "Descargar e instalar" }) as HTMLButtonElement;
  expect(ir.disabled).toBe(true);
  await s.u.click(d.getByRole("checkbox"));
  s.respuestas["POST /motores/k/instalar"] = () => ({});
  await s.u.click(ir);
  expect(pedido(s, "/motores/k/instalar")!.cuerpo).toEqual({ acepta_licencias: true });
  act(() => s.evento({ tipo: "instalacion", motor: "k", que: "instalar", resumen: null, etapa: "Descargando", paso: 3.2e9, de: 6.4e9, estado: "en_marcha", error: null }));
  expect(screen.getByRole("progressbar", { name: "Descarga" }).getAttribute("aria-valuenow")).toBe("50");
  expect(boton("Detener")).toBeTruthy();
  await s.u.click(screen.getByRole("checkbox", { name: "Solo con sonido" }));
  expect(screen.queryByText("Wan 2.2 5B")).toBeNull();
});

test("Modelos: usa los archivos que la persona ya tiene", async () => {
  const s = await abrir(estadoBase(), [{ ...motor, por_descargar: 3.2e9, faltas: [{ causa: "No está instalado.", que_hacer: "Instálalo.", instalar: true }] }]);
  await s.u.click(boton("Ir a Modelos"));
  expect(screen.getByText(/^Faltan 3,2 GB/)).toBeTruthy();
  await s.u.click(boton("Ya los tengo descargados"));
  expect((boton("Elegir carpeta") as HTMLButtonElement).disabled).toBe(true);
  await s.u.click(within(screen.getByRole("dialog")).getByRole("checkbox"));
  p.elegirCarpeta.mockResolvedValue("D:\\modelos");
  s.respuestas["POST /motores/k/aprovechar"] = () => ({});
  await s.u.click(boton("Elegir carpeta"));
  expect(pedido(s, "/motores/k/aprovechar")!.cuerpo).toEqual({ acepta_licencias: true, carpeta: "D:\\modelos" });
  const base = { tipo: "instalacion" as const, motor: "k", que: "buscar" as const, error: null };
  act(() => s.evento({ ...base, etapa: "Comprobando x", paso: 1, de: 4, estado: "en_marcha", resumen: null }));
  expect(screen.getByRole("progressbar", { name: "Comprobación" })).toBeTruthy();
  act(() => s.evento({ ...base, etapa: "Búsqueda completa", paso: null, de: null, estado: "terminada", resumen: { encontrados: ["Pesos"], faltan: ["Voz"], distintos: ["clip.bin"] } }));
  expect(screen.getByText(/Se reconocieron 1 archivo|Se reconoció 1 archivo/)).toBeTruthy();
  expect(screen.getByText(/otra versión y no sirven: clip.bin/)).toBeTruthy();
  expect(screen.getByText("Falta: Voz.")).toBeTruthy();
  act(() => s.evento({ ...base, etapa: "Búsqueda completa", paso: null, de: null, estado: "terminada", resumen: { encontrados: [], faltan: ["ComfyUI"], distintos: [] } }));
  expect(screen.getByText("En esa carpeta no está lo que falta: ComfyUI.")).toBeTruthy();
  s.respuestas["POST /motores/k/instalar"] = () => ({});
  await s.u.click(boton("Descargar lo que falta (3,2 GB) e instalar"));
  expect(pedido(s, "/motores/k/instalar")!.cuerpo).toEqual({ acepta_licencias: true });
});

test("elige dónde guardar los videos y vuelve a la carpeta de siempre", async () => {
  const s = await abrir(estadoBase());
  const c = within(screen.getByRole("region", { name: "Carpeta de los videos" }));
  expect(c.queryByRole("button", { name: "Usar la de VideoForja" })).toBeNull();
  s.respuestas["POST /carpeta"] = () => ({});
  p.elegirCarpeta.mockResolvedValue(null);
  await s.u.click(c.getByRole("button", { name: "Cambiar carpeta" }));
  expect(pedido(s, "/carpeta")).toBeUndefined();
  p.elegirCarpeta.mockResolvedValue("D:\\Mis videos");
  await s.u.click(c.getByRole("button", { name: "Cambiar carpeta" }));
  expect(pedido(s, "/carpeta")!.cuerpo).toEqual({ ruta: "D:\\Mis videos" });
  act(() => s.evento({ tipo: "carpeta", ruta: "D:\\Mis videos", elegida: true, disponible: false }));
  expect(c.getByRole("alert").textContent).toContain("Conecta su disco");
  await s.u.click(c.getByRole("button", { name: "Usar la de VideoForja" }));
  expect(s.pedidos.filter((x) => x.ruta === "/carpeta").at(-1)!.cuerpo).toEqual({ ruta: null });
});

test("no ofrece instalar en una GPU que no sirve", async () => {
  const s = await abrir(estadoBase(), [{ ...motor, faltas: [{ causa: "Necesita NVIDIA.", que_hacer: "Usa otra GPU." }, { causa: "No está.", que_hacer: "Instala.", instalar: true }] }]);
  await s.u.click(boton("Ir a Modelos"));
  expect(screen.queryByRole("button", { name: "Instalar" })).toBeNull();
});

test("cerrar durante una generación pregunta antes", async () => {
  const e = estadoBase();
  e.trabajos = [trabajo(1, "generando")];
  const s = await abrir(e);
  let detener = false;
  act(() => void (detener = p.avisarCierre!()));
  expect(detener).toBe(true);
  await s.u.click(boton("Cerrar de todos modos"));
  expect(p.cerrarVentana).toHaveBeenCalled();
  act(() => s.evento({ tipo: "trabajo", trabajo: trabajo(1, "terminado", 1) }));
  expect(screen.getByText("Ya puedes cerrar")).toBeTruthy(); // terminó con la pregunta abierta: no inventa otro motivo
  expect(screen.queryByText("Se están creando subtítulos")).toBeNull();
  expect(p.avisarCierre!()).toBe(false);
});

test("si se corta la conexión se reconecta sola; si no puede, lo explica", async () => {
  const s = await abrir();
  act(() => s.cortar());
  expect(screen.getByText(/Reconectando/)).toBeTruthy();
  await waitFor(() => expect(screen.queryByText(/Reconectando/)).toBeNull(), { timeout: 2000 });
  expect(p.conectar).toHaveBeenCalledTimes(2);
  p.conectar.mockRejectedValue({ causa: "El servicio local se cerró al arrancar.", que_hacer: "Pulsa Volver a intentar." });
  act(() => s.cortar());
  expect(await screen.findByText("El servicio local se cerró al arrancar.", {}, { timeout: 2000 })).toBeTruthy();
  p.conectar.mockResolvedValue({ puerto: 1, token: "t" });
  await s.u.click(boton("Volver a intentar"));
  expect(await screen.findByRole("heading", { name: "Crear video con sonido" })).toBeTruthy();
});

test("el estado se actualiza por eventos y mantiene el orden", () => {
  let e = reducir(null, { tipo: "estado", ...estadoBase() });
  for (const t of [trabajo(2, "en_cola"), trabajo(1, "en_cola"), trabajo(2, "generando")]) e = reducir(e, { tipo: "trabajo", trabajo: t });
  expect(e!.trabajos.map((t) => [t.id, t.estado])).toEqual([[1, "en_cola"], [2, "generando"]]);
  e = reducir(e, { tipo: "trabajo", trabajo: trabajo(1, "terminado", 1, 1, { oculto: 1 }) });
  expect(e!.trabajos.map((t) => t.id)).toEqual([2]);
});

test("accesibilidad de las dos pantallas", async () => {
  const e = estadoBase();
  e.trabajos = [trabajo(1, "terminado", 2, 2), trabajo(2, "generando")];
  const s = await abrir(e);
  const faltas = async () => (await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } })).violations.map((v) => `${v.id}: ${v.nodes[0]!.html}`);
  expect(await faltas()).toEqual([]);
  await s.u.click(boton("Modelos"));
  expect(await faltas()).toEqual([]);
});

test("una respuesta que llega tarde no pisa el estado en vivo", async () => {
  const s = await abrir();
  s.respuestas["POST /trabajos"] = () => {
    act(() => s.evento({ tipo: "trabajo", trabajo: trabajo(1, "generando") }));
    return new Response(JSON.stringify(trabajo(1, "en_cola")));
  };
  await s.u.type(screen.getByRole("textbox", { name: /Qué se ve/ }), "x");
  await s.u.click(boton("Generar video"));
  await screen.findByText("Video añadido a la cola.");
  expect(screen.getByText("Preparando…")).toBeTruthy();
});
