import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { beforeEach, expect, test, vi } from "vitest";
import { App } from "../App";
import { avanzar, comenzar } from "../editor/historial";
import { momento } from "../editor/dibujo";
import { vacio, type Documento, type Medios } from "../editor/modelo";
import * as O from "../editor/operaciones";
import { ProveedorServicio } from "../servicio/estado";
import type { Medio } from "../servicio/tipos";
import { estadoBase, montarServicio } from "./servicioFalso";

const p = vi.hoisted(() => ({ conectar: vi.fn(), elegirArchivos: vi.fn() }));
vi.mock("../servicio/plataforma", () => ({
  ...p, elegirVideos: vi.fn(), elegirDestino: vi.fn(), mostrarExportado: vi.fn(), cerrarVentana: vi.fn(), elegirImagen: vi.fn(), mostrarClip: vi.fn(), mostrarRegistro: vi.fn(),
  alArrastrar: () => () => {}, alPedirCierre: () => () => {},
}));
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  p.conectar.mockResolvedValue({ puerto: 1, token: "t" });
  HTMLMediaElement.prototype.pause = HTMLMediaElement.prototype.load = () => {};
});
const medio = (id: number): Medio => ({ id, nombre: `v${id}.mp4`, tipo: "video", fps: "24", duracion: 4, ancho: 768, alto: 432, con_sonido: true, disponible: true, url: null, ligera: { estado: "falta", url: null } });
const M: Medios = { 1: medio(1), 2: medio(2) };
const dos = () => O.desdeLista([1, 2].map((m) => ({ medio: m, transicion: "corte" as const, segundos: 0.5 })), M);

async function abrir(doc: Documento) {
  const s = montarServicio(estadoBase());
  const disco = { doc, caido: false };
  s.respuestas["GET /proyectos"] = () => [{ id: 1, nombre: "Playa", actualizado: "2026-01-01T00:00:00Z", clips: 2, duracion: 8 }];
  s.respuestas["GET /proyectos/1"] = () => ({ id: 1, nombre: "Playa", doc: disco.doc });
  s.respuestas["POST /proyectos/1"] = (c) => (disco.caido ? new Response(JSON.stringify({ causa: "No queda espacio en el disco.", que_hacer: "Libera espacio." }), { status: 507 }) : ((disco.doc = c.doc ?? disco.doc), { id: 1 }));
  s.respuestas["POST /medios/preparar"] = (c) => c.medios.map((id: number) => M[id]);
  render(<ProveedorServicio><App /></ProveedorServicio>);
  const u = userEvent.setup();
  await u.click(await screen.findByRole("button", { name: "Unir y editar" }));
  await u.click(screen.getByRole("button", { name: "Editor" }));
  await u.click(await screen.findByRole("button", { name: "Abrir Playa" }));
  await screen.findByRole("region", { name: "Línea de tiempo" });
  return { s, u, disco };
}
const clips = () => within(screen.getByRole("list", { name: "Clips de Video" })).getAllByRole("button");

test("cada edición se guarda y Unir no la pierde al ir y volver", async () => {
  const { u, disco } = await abrir(dos());
  await screen.findByRole("button", { name: /^v2.mp4/ });
  expect(clips()).toHaveLength(2);
  await u.click(clips()[0]!);
  await u.click(screen.getByRole("button", { name: "Mover después" }));
  await waitFor(() => expect(disco.doc.clips.find((c) => c.id === 1)!.inicio).toBe(96));
  await u.click(screen.getByRole("button", { name: "Unir" }));
  await u.click(screen.getByRole("button", { name: "Editor" }));
  await u.click(screen.getByRole("button", { name: "Deshacer" }));
  await waitFor(() => expect(disco.doc.clips.find((c) => c.id === 1)!.inicio).toBe(0));
  expect((await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } })).violations.map((v) => v.id)).toEqual([]);
});

test("si no se puede guardar, lo dice, sigue intentándolo y no deja salir", async () => {
  const { u, disco } = await abrir(dos());
  disco.caido = true;
  await u.click(clips()[0]!);
  await u.click(screen.getByRole("button", { name: "Borrar" }));
  expect(await screen.findByText(/No queda espacio en el disco/)).toBeTruthy();
  expect((screen.getByRole("button", { name: "Proyectos" }) as HTMLButtonElement).disabled).toBe(true);
  disco.caido = false;
  await waitFor(() => expect(disco.doc.clips).toHaveLength(1), { timeout: 4000 });
  await screen.findByText("Guardado");
  expect(screen.queryByText(/No queda espacio/)).toBeNull();
});

test("los atajos no actúan mientras se escribe ni en otra pantalla", async () => {
  const { u, disco } = await abrir(dos());
  await u.click(clips()[0]!);
  await u.type(screen.getByRole("textbox", { name: "Nombre del proyecto" }), "s{Delete}");
  expect(disco.doc.clips).toHaveLength(2);
  await u.click(clips()[0]!);
  await u.click(screen.getByRole("button", { name: "Modelos" }));
  await u.keyboard("{Delete}");
  await act(async () => {});
  expect(disco.doc.clips).toHaveLength(2);
});

test("deshacer no tiene límite y junta los movimientos seguidos de un control", () => {
  let h = comenzar(vacio());
  for (let i = 1; i <= 500; i++) h = avanzar(h, { tipo: "editar", f: (d) => ({ ...d, ancho: 100 + i }), hora: i });
  for (let i = 0; i < 500; i++) h = avanzar(h, { tipo: "deshacer" });
  expect(h.doc.ancho).toBe(1280);
  for (let i = 0; i < 500; i++) h = avanzar(h, { tipo: "rehacer" });
  expect(h.doc.ancho).toBe(600);
  const antes = h.pasado.length;
  for (let i = 1; i <= 20; i++) h = avanzar(h, { tipo: "editar", f: (d) => ({ ...d, alto: i }), clave: "alto", hora: 1000 + i * 20 });
  expect(h.pasado.length).toBe(antes + 1);
  expect(avanzar(h, { tipo: "deshacer" }).doc.alto).toBe(720);
});

test("fundidos y transiciones: la imagen y el sonido de cada clip en cada instante", () => {
  const d = O.cambiar(O.ponerTransicion(dos(), 2, "negro", 1), 1, { entra: 24 }); // se cruzan de 72 a 96
  const [a, b] = [d.clips.find((c) => c.id === 1)!, d.clips.find((c) => c.id === 2)!];
  expect([0, 12, 24].map((n) => momento(d, a, n).alfa)).toEqual([0, 0.5, 1]);
  expect([72, 78, 84].map((n) => momento(d, a, n).alfa)).toEqual([1, 0.5, 0]);
  expect([84, 90, 96].map((n) => momento(d, b, n).alfa)).toEqual([0, 0.5, 1]);
  expect(momento(d, b, 84).sonido).toBe(0);
  const e = O.ponerTransicion(dos(), 2, "deslizar", 1);
  const [f, g] = [e.clips.find((c) => c.id === 1)!, e.clips.find((c) => c.id === 2)!];
  expect([momento(e, f, 84).dx, momento(e, g, 84).dx]).toEqual([-0.5, 0.5]);
});
