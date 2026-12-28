import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { beforeEach, expect, test, vi } from "vitest";
import { App } from "../App";
import { conVoz, juntar, tramosDeVoz } from "../editor/mezcla";
import { enPista, fin, nombrePista, total, vacio, type Documento, type Medios } from "../editor/modelo";
import * as O from "../editor/operaciones";
import { ProveedorServicio } from "../servicio/estado";
import type { FichaVoz, Medio, Transcripcion } from "../servicio/tipos";
import { estadoBase, montarServicio } from "./servicioFalso";

const p = vi.hoisted(() => ({ conectar: vi.fn(), elegirSrt: vi.fn(), elegirDestinoSrt: vi.fn() }));
vi.mock("../servicio/plataforma", () => ({
  ...p, elegirArchivos: vi.fn(), elegirVideos: vi.fn(), elegirDestino: vi.fn(), mostrarExportado: vi.fn(), cerrarVentana: vi.fn(), elegirImagen: vi.fn(), mostrarClip: vi.fn(), mostrarRegistro: vi.fn(),
  alArrastrar: () => () => {}, alPedirCierre: () => () => {},
}));
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  p.conectar.mockResolvedValue({ puerto: 1, token: "t" });
  HTMLMediaElement.prototype.pause = HTMLMediaElement.prototype.load = () => {};
  HTMLMediaElement.prototype.play = async () => {};
});
const video: Medio = { id: 1, nombre: "v.mp4", tipo: "video", fps: "24", duracion: 10, ancho: 640, alto: 360, con_sonido: true, disponible: true, url: null };
const suena = (id: number, duracion: number, voz: [number, number][] = []): Medio => ({ id, nombre: `s${id}.wav`, tipo: "sonido", fps: null, duracion, ancho: null, alto: null, con_sonido: true, disponible: true, url: `/ver/${id}`, ligera: { estado: "lista", url: null, voz } });
const M: Medios = { 1: video, 2: suena(2, 3, [[0.5, 1.5]]), 3: suena(3, 10) };
const montaje = () => {
  let d = O.insertar(vacio(), video, 0)[0];
  d = O.insertarVoz(d, M[2]!, 48)[0]; // habla de 2,5 a 3,5 s
  return O.insertar(d, M[3]!, 0)[0];
};
const textos = (d: Documento) => O.subtitulos(d).map((c) => [c.inicio, fin(c), c.texto!.contenido]);

test("los subtítulos van en su pista, sin solapes y dentro del montaje", () => {
  const d = O.ponerSubtitulos(montaje(), [
    { desde: 2, hasta: 5, texto: "dos" }, { desde: 0, hasta: 1, texto: "uno" }, { desde: 4, hasta: 4.01, texto: "tres" }, { desde: 4, hasta: 6, texto: "también" }, { desde: 9, hasta: 20, texto: "largo" }, { desde: 11, hasta: 12, texto: "fuera" },
  ]);
  expect(textos(d)).toEqual([[0, 24, "uno"], [48, 96, "dos"], [96, 144, "tres\ntambién"], [216, 240, "largo"]]);
  expect(d.pistas[0]!.tipo).toBe("subtitulos");
  expect(total(d)).toBe(240);
  expect(new Set(d.clips.map((c) => c.id)).size).toBe(d.clips.length);
  expect(O.ordenar(d)).toBe(d);
  const e = O.ponerSubtitulos(O.cambiarAspecto(d, { y: -0.4, texto: { color: "#ffff00" } }), [{ desde: 1, hasta: 2, texto: "nuevo" }]);
  expect(textos(e)).toEqual([[24, 48, "nuevo"]]); // sustituye, y conserva el aspecto elegido
  expect([O.aspectoSubtitulos(e).y, O.aspectoSubtitulos(e).texto.color]).toEqual([-0.4, "#ffff00"]);
  expect(O.comoLista(d)[1]).toEqual({ desde: 2, hasta: 4, texto: "dos" });
});

test("cambiar el aspecto conserva cada texto; juntar, añadir y quitar", () => {
  const d = O.ponerSubtitulos(montaje(), [{ desde: 0, hasta: 1, texto: "a" }, { desde: 2, hasta: 3, texto: "b" }, { desde: 3, hasta: 4, texto: "c" }]);
  const g = O.cambiarAspecto(d, { x: 0.1, texto: { tamano: 0.1 } });
  expect(textos(g)).toEqual(textos(d));
  expect(O.subtitulos(g).every((c) => c.x === 0.1 && c.texto!.tamano === 0.1)).toBe(true);
  expect(g.clips.filter((c) => c.medio)).toEqual(d.clips.filter((c) => c.medio));
  expect(textos(O.juntarSiguiente(d, O.subtitulos(d)[0]!.id))).toEqual([[0, 72, "a b"], [72, 96, "c"]]);
  expect(O.juntarSiguiente(d, O.subtitulos(d)[2]!.id)).toBe(d);
  expect(textos(O.agregarSubtitulo(d, 30)[0])[1]).toEqual([30, 48, ""]); // cabe en el hueco
  expect(O.ordenar(O.agregarSubtitulo(d, 12)[0]).clips).toEqual(O.agregarSubtitulo(d, 12)[0].clips);
  expect(textos(O.agregarSubtitulo(vacio(), 5)[0])).toEqual([[5, 65, ""]]);
  const sin = O.quitarPista(d, O.pistaSubtitulos(d)!.id);
  expect([O.subtitulos(sin), O.pistaSubtitulos(sin)]).toEqual([[], undefined]);
});

test("la voz tiene pista propia y la música baja solo mientras se habla", () => {
  const d = montaje();
  const voz = d.pistas.find((x) => x.voz)!;
  expect([voz.tipo, nombrePista(d, voz), enPista(d, voz.id)[0]!.inicio]).toEqual(["sonido", "Voz", 48]);
  expect(nombrePista(d, d.pistas.find((x) => x.tipo === "sonido" && !x.voz)!)).toBe("Sonido");
  const t = tramosDeVoz(d, M);
  expect(t).toEqual([[2.5, 3.5]]);
  // Los mismos valores que comprueba pruebas/test_voz.py en el video exportado.
  for (const [s, e] of [[0.5, 1], [2.1, 1], [2.375, 0.625], [2.6, 0.25], [3.4, 0.25], [3.8, 0.625], [4.3, 1]] as const) expect(conVoz(t, 0.25, s)).toBeCloseTo(e, 5);
  expect(conVoz(t, 1, 3)).toBe(1);
  expect(tramosDeVoz(O.cambiarPista(d, voz.id, { muda: true }), M)).toEqual([]);
  expect(tramosDeVoz(O.cambiarPista(d, voz.id, { voz: false }), M)).toEqual([]);
  expect(tramosDeVoz(O.cambiarVelocidad(d, enPista(d, voz.id)[0]!.id, 2, M), M)).toEqual([[2.25, 2.75]]);
  expect(juntar([[5, 6], [1, 2], [2.5, 3]])).toEqual([[1, 3], [5, 6]]);
});

test("el sonido separado de una pista de voz sigue siendo voz", () => {
  const d = O.cambiarPista(O.insertar(vacio(), video, 0)[0], 2, { voz: true });
  const [r, id] = O.separarSonido(d, 1, M);
  expect(r.pistas.find((x) => x.id === r.clips.find((c) => c.id === id)!.pista)).toMatchObject({ tipo: "sonido", voz: true });
});

const ficha = (faltas: FichaVoz["faltas"] = []): FichaVoz => ({ id: "voz", nombre: "Subtítulos y voces", licencias: [], por_descargar: 0, limites: ["Cita Sharvard."], faltas, idiomas: ["auto"], voces: [{ id: "a", nombre: "Ana", citar: "Corpus Ana, CC BY" }, { id: "b", nombre: "Beto", citar: null }] });
async function abrir(faltas: FichaVoz["faltas"] = []) {
  const s = montarServicio(estadoBase());
  const disco = { doc: montaje() };
  s.respuestas["GET /voz"] = () => ficha(faltas);
  s.respuestas["GET /proyectos"] = () => [{ id: 1, nombre: "Faro", actualizado: "2026-01-01T00:00:00Z", clips: 2, duracion: 8 }];
  s.respuestas["GET /proyectos/1"] = () => ({ id: 1, nombre: "Faro", doc: disco.doc });
  s.respuestas["POST /proyectos/1"] = (c) => ((disco.doc = c.doc ?? disco.doc), { id: 1 });
  s.respuestas["POST /medios/preparar"] = (c) => c.medios.map((id: number) => M[id]);
  render(<ProveedorServicio><App /></ProveedorServicio>);
  const u = userEvent.setup();
  await u.click(await screen.findByRole("button", { name: "Unir y editar" }));
  await u.click(screen.getByRole("button", { name: "Editor" }));
  await u.click(await screen.findByRole("button", { name: "Abrir Faro" }));
  await screen.findByRole("region", { name: "Línea de tiempo" });
  const tr = (x: Partial<Transcripcion>) => act(() => s.evento({ tipo: "transcripcion", id: "h", vuelta: 1, estado: "en_marcha", etapa: "Escuchando", parte: 0.4, error: null, ...x }));
  return { s, u, disco, tr };
}
const sinFallos = async () => expect((await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } })).violations.map((v) => v.id)).toEqual([]);

test("crear subtítulos: avance, llegada desde otro panel, edición, deshacer y SRT", async () => {
  const { s, u, disco, tr } = await abrir();
  s.respuestas["POST /subtitulos"] = () => ({ id: "h", vuelta: 1, estado: "en_marcha" });
  s.respuestas["GET /subtitulos/h"] = () => ({ idioma: "es", subtitulos: [{ desde: 0, hasta: 1, texto: "Hola" }, { desde: 1, hasta: 2, texto: "mundo" }] });
  await u.click(screen.getByRole("radio", { name: "Subtítulos" }));
  await u.click(screen.getByRole("button", { name: "Crear subtítulos" }));
  const pedido = s.pedidos.find((x) => x.ruta === "/subtitulos")!.cuerpo;
  expect(pedido.pistas).toEqual(disco.doc.pistas.filter((x) => x.tipo === "video" || x.tipo === "sonido").map((x) => x.id)); // sin la música
  tr({});
  expect(screen.getByRole("progressbar", { name: "Creando subtítulos" }).getAttribute("aria-valuenow")).toBe("40");
  await sinFallos();
  await u.click(screen.getByRole("radio", { name: "Mezcla" }));
  tr({ estado: "terminada", etapa: "", parte: 1 });
  await waitFor(() => expect(O.subtitulos(disco.doc)).toHaveLength(2));
  await u.click(screen.getByRole("radio", { name: "Subtítulos" }));
  await u.type(screen.getByRole("textbox", { name: "Texto del subtítulo 1" }), "s");
  await waitFor(() => expect(O.subtitulos(disco.doc)[0]!.texto!.contenido).toBe("Holas"));
  await sinFallos();
  p.elegirDestinoSrt.mockResolvedValue("C:\\a.srt");
  s.respuestas["POST /subtitulos/guardar"] = () => ({ ruta: "C:\\a.srt" });
  await u.click(screen.getByRole("button", { name: "Exportar SRT" }));
  await screen.findByText("Archivo SRT guardado.");
  expect(s.pedidos.find((x) => x.ruta === "/subtitulos/guardar")!.cuerpo.subtitulos).toEqual([{ desde: 0, hasta: 1, texto: "Holas" }, { desde: 1, hasta: 2, texto: "mundo" }]);
  p.elegirSrt.mockResolvedValue("C:\\b.srt");
  s.respuestas["POST /subtitulos/leer"] = () => ({ subtitulos: [{ desde: 3, hasta: 4, texto: "Otro" }, { desde: 99, hasta: 100, texto: "x" }] });
  await u.click(screen.getByRole("button", { name: "Importar SRT" }));
  await screen.findByText(/Importados 1 subtítulo\. 1 queda fuera/);
  await u.click(screen.getByRole("button", { name: "Deshacer" }));
  await waitFor(() => expect(O.subtitulos(disco.doc)).toHaveLength(2));
});

test("avisa si el montaje cambió mientras se escuchaba y muestra los errores", async () => {
  const { s, u, disco, tr } = await abrir();
  let vuelta = 0;
  s.respuestas["POST /subtitulos"] = () => ({ id: "h", vuelta: ++vuelta, estado: "en_marcha" });
  s.respuestas["GET /subtitulos/h"] = () => ({ subtitulos: [{ desde: 0, hasta: 1, texto: "Hola" }] });
  await u.click(screen.getByRole("radio", { name: "Subtítulos" }));
  await u.click(screen.getByRole("button", { name: "Crear subtítulos" }));
  tr({ estado: "error", error: { causa: "No se oye a nadie hablar.", que_hacer: "Elige otra pista." } });
  await screen.findByText("No se oye a nadie hablar.");
  expect(O.subtitulos(disco.doc)).toHaveLength(0);
  await u.click(screen.getByRole("button", { name: "Crear subtítulos" }));
  tr({ vuelta: 2 });
  await u.click(within(screen.getByRole("list", { name: "Clips de Video" })).getByRole("button"));
  await u.click(screen.getByRole("button", { name: "Borrar" }));
  await waitFor(() => expect(disco.doc.clips.some((c) => c.medio === 1)).toBe(false));
  tr({ vuelta: 2, estado: "terminada" });
  await screen.findByText("El montaje cambió mientras se creaban los subtítulos.");
});

test("voz: crea una vez, escucha y añade en el cursor", async () => {
  const { s, u, disco } = await abrir();
  s.respuestas["POST /voz"] = () => M[2];
  await u.click(screen.getByRole("radio", { name: "Voz" }));
  expect(screen.getByText(/Corpus Ana, CC BY/)).toBeTruthy();
  await sinFallos();
  await u.type(screen.getByRole("textbox", { name: "Texto que se dirá" }), "Hola");
  await u.click(screen.getByRole("button", { name: "Escuchar" }));
  await screen.findByText(/^Dura \d/);
  await u.click(screen.getByRole("button", { name: "Añadir en el cursor" }));
  await waitFor(() => expect(disco.doc.clips.filter((c) => c.medio === 2)).toHaveLength(2));
  expect(s.pedidos.filter((x) => x.ruta === "/voz" && x.metodo === "POST").map((x) => x.cuerpo)).toEqual([{ texto: "Hola", voz: "a", velocidad: 1 }]);
});

test("mezcla: volumen, silencio, voz y música de cada pista", async () => {
  const { u, disco } = await abrir();
  await u.click(screen.getByRole("radio", { name: "Mezcla" }));
  await sinFallos();
  const de = (n: string) => within(screen.getByRole("region", { name: `Mezcla de ${n}` }));
  await u.click(de("Voz").getByRole("checkbox", { name: /Aquí se habla/ }));
  await u.click(de("Música").getByRole("checkbox", { name: "Silenciar la pista" }));
  await waitFor(() => expect(disco.doc.pistas.filter((x) => x.voz || x.muda).map((x) => x.tipo)).toEqual(["musica"]));
  expect(screen.getByText(/marca la pista donde está la voz/)).toBeTruthy();
});

test("sin instalar: lo dice, lleva a Modelos y deja importar SRT", async () => {
  const { u } = await abrir([{ causa: "Las voces no están instaladas.", que_hacer: "Instálalas en Modelos.", instalar: true }]);
  await u.click(screen.getByRole("radio", { name: "Subtítulos" }));
  expect((screen.getByRole("button", { name: "Crear subtítulos" }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("button", { name: "Importar SRT" }) as HTMLButtonElement).disabled).toBe(false);
  await u.click(screen.getByRole("button", { name: "Ir a Modelos" }));
  const tarjeta = within(await screen.findByRole("article", { name: "Subtítulos y voces" }));
  expect(tarjeta.getByRole("button", { name: "Instalar" })).toBeTruthy();
  await sinFallos();
});
