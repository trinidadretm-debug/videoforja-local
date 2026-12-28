import { expect, test } from "vitest";
import { anterior, enPista, fin, total, vacio, type Documento, type Medios } from "../editor/modelo";
import * as O from "../editor/operaciones";
import type { Medio } from "../servicio/tipos";

const medio = (id: number, duracion = 4, extra: Partial<Medio> = {}): Medio => ({ id, nombre: `v${id}`, tipo: "video", duracion, ancho: 640, alto: 360, fps: "24", con_sonido: true, disponible: true, url: null, ...extra });
const M: Medios = { 1: medio(1), 2: medio(2, 2), 3: medio(3, 10, { tipo: "sonido", ancho: null, alto: null, fps: null }) };
const lista = (...ids: number[]) => O.desdeLista(ids.map((m) => ({ medio: m, transicion: "corte" as const, segundos: 0.5 })), M);
const ver = (d: Documento, pista = 2) => enPista(d, pista).map((c) => [c.id, c.inicio, fin(c)]);

/** Lo que siempre debe cumplirse, pase lo que pase. */
function sano(d: Documento) {
  for (const c of d.clips) {
    expect(c.dura).toBeGreaterThan(0);
    expect(c.inicio).toBeGreaterThanOrEqual(0);
    expect(Number.isInteger(c.inicio) && Number.isInteger(c.dura)).toBe(true);
    expect(c.desde).toBeGreaterThanOrEqual(0);
    if (c.medio) expect(c.desde + (c.dura * c.velocidad) / 24).toBeLessThanOrEqual(M[c.medio]!.duracion + c.velocidad / 24 + 0.01); // un clip dura al menos un fotograma
    const a = anterior(d, c);
    if (a) c.transicion === "corte" ? expect(fin(a)).toBeLessThanOrEqual(c.inicio) : expect(fin(a)).toBeGreaterThan(c.inicio);
    expect(d.pistas.some((p) => p.id === c.pista)).toBe(true);
  }
  expect(new Set(d.clips.map((c) => c.id)).size).toBe(d.clips.length);
}

test("el primer video decide el formato y los demás van detrás", () => {
  const d = lista(1, 2);
  expect([d.ancho, d.alto, d.fps]).toEqual([640, 360, "24"]);
  expect(ver(d)).toEqual([[1, 0, 96], [2, 96, 144]]);
});
test("dividir conserva el contenido y borrar juntando cierra el hueco", () => {
  const d = O.dividir(lista(1, 2), 1, 36);
  expect(ver(d)).toEqual([[1, 0, 36], [3, 36, 96], [2, 96, 144]]);
  expect(d.clips.find((c) => c.id === 3)!.desde).toBeCloseTo(1.5);
  expect(O.dividir(d, 1, 36)).toBe(d);
  expect(ver(O.borrar(d, 3))).toEqual([[1, 0, 36], [2, 96, 144]]);
  expect(ver(O.borrar(d, 3, true))).toEqual([[1, 0, 36], [2, 36, 84]]);
});
test("juntar no choca con una música que sigue sonando", () => {
  let d = O.insertar(lista(1, 2), M[3]!, 0)[0];
  d = O.agregarTexto(d, 100)[0];
  const r = O.borrar(d, 1, true);
  expect(ver(r)).toEqual([[2, 0, 48]]);
  expect(ver(r, 1)[0]![1]).toBe(4);
  expect(ver(r, 4)[0]![1]).toBe(0);
  sano(r);
});
test("recortar respeta el archivo y a los vecinos", () => {
  let d = O.recortarInicio(lista(1, 2), 1, 24);
  expect(d.clips[0]).toMatchObject({ inicio: 24, dura: 72, desde: 1 });
  expect(O.recortarInicio(d, 1, -50).clips[0]).toMatchObject({ inicio: 0, dura: 96, desde: 0 });
  expect(fin(O.recortarFin(d, 1, 500, M).clips[0]!)).toBe(96);
  expect(fin(O.recortarFin(d, 2, 500, M).clips[1]!)).toBe(144);
  d = O.recortarFin(d, 1, 0, M);
  expect(d.clips[0]!.dura).toBe(1);
});
test("mover busca el hueco más cercano y no mezcla tipos de pista", () => {
  const d = lista(1, 2);
  expect(ver(O.mover(d, 1, 200))).toEqual([[2, 96, 144], [1, 200, 296]]);
  expect(ver(O.mover(d, 1, 60))).toEqual([[1, 0, 96], [2, 96, 144]]);
  expect(O.mover(d, 1, 0, 3).clips[0]!.pista).toBe(2);
  const [e, p] = O.agregarPista(d, "video");
  expect(e.pistas.map((x) => x.tipo)).toEqual(["texto", "video", "video", "sonido", "musica"]);
  expect(e.pistas[1]!.id).toBe(p);
  expect(O.mover(e, 2, 10, p).clips[1]).toMatchObject({ pista: p, inicio: 10 });
});
test("transición: solapa, adelanta lo demás y se puede quitar", () => {
  const d = O.agregarTexto(lista(1, 2, 1), 150)[0];
  const t = O.ponerTransicion(d, 2, "cruzado", 0.5);
  expect(ver(t)).toEqual([[1, 0, 96], [2, 84, 132], [3, 132, 228]]);
  expect(ver(t, 1)[0]![1]).toBe(138);
  expect(ver(O.ponerTransicion(t, 2, "corte", 0))).toEqual(ver(d));
  expect(O.cruceDe(O.ponerTransicion(d, 2, "negro", 9), O.ponerTransicion(d, 2, "negro", 9).clips[1]!)).toBe(24);
  expect(O.dividir(t, 1, 90)).toBe(t);
  const m = O.mover(t, 1, 300);
  expect(m.clips.every((c) => c.transicion === "corte")).toBe(true);
});
test("duplicar, intercambiar, velocidad y separar sonido", () => {
  const d = lista(1, 2);
  expect(ver(O.duplicar(d, 1)[0])).toEqual([[1, 0, 96], [3, 96, 192], [2, 192, 240]]);
  expect(ver(O.intercambiar(d, 1, 1))).toEqual([[2, 0, 48], [1, 48, 144]]);
  expect(O.intercambiar(d, 1, -1)).toBe(d);
  expect(ver(O.cambiarVelocidad(d, 1, 2, M))).toEqual([[1, 0, 48], [2, 48, 96]]);
  expect(ver(O.cambiarVelocidad(d, 1, 0.5, M))).toEqual([[1, 0, 192], [2, 192, 240]]);
  const [s, id] = O.separarSonido(d, 1, M);
  expect(s.clips.find((c) => c.id === id)).toMatchObject({ pista: 3, inicio: 0, dura: 96, mudo: false });
  expect(s.clips[0]!.mudo).toBe(true);
  expect(O.separarSonido(s, 1, M)[0]).toBe(s);
});
test("cambiar los fotogramas por segundo no separa lo que estaba pegado", () => {
  const d = O.cambiarFormato(O.dividir(lista(1, 2), 1, 35), { fps: "30000/1001" });
  const v = ver(d);
  expect(v[0]![2]).toBe(v[1]![1]);
  expect(v[1]![2]).toBe(v[2]![1]);
  expect(total(d)).toBe(Math.round((144 * 30000) / 1001 / 24));
});
test("el imán acerca el borde más próximo", () => {
  const d = lista(1, 2);
  expect(O.iman(d, [100, 148], 2, 60, 6)).toEqual({ ajuste: -4, en: 96 });
  expect(O.iman(d, [70], 2, 60, 6).en).toBeNull();
  expect(O.iman(d, [62], 2, 60, 6).en).toBe(60);
});
test("miles de ediciones al azar nunca dejan la línea de tiempo en mal estado", () => {
  let x = 7;
  const azar = (n: number) => (x = (x * 48271) % 2147483647) % n;
  for (let vuelta = 0; vuelta < 25; vuelta++) {
    let d = vacio();
    d = O.insertar(d, M[1]!, 0)[0];
    for (let k = 0; k < 120; k++) {
      const c = d.clips[azar(d.clips.length || 1)];
      const n = azar(400);
      const id = c?.id ?? 0;
      const congelado = JSON.stringify(d);
      const antes = d;
      const ops = [
        () => O.insertar(d, M[1 + azar(3)]!, n)[0], () => O.agregarTexto(d, n)[0], () => O.mover(d, id, n, d.pistas[azar(d.pistas.length)]!.id), () => O.recortarInicio(d, id, n), () => O.recortarFin(d, id, n, M),
        () => O.dividir(d, id, c ? c.inicio + azar(c.dura) : 0), () => O.duplicar(d, id)[0], () => O.borrar(d, id, azar(2) > 0), () => O.intercambiar(d, id, azar(2) ? 1 : -1),
        () => O.ponerTransicion(d, id, (["corte", "cruzado", "negro", "deslizar"] as const)[azar(4)]!, 0.2 + azar(20) / 10), () => O.cambiarVelocidad(d, id, 0.25 + azar(15) / 4, M), () => O.separarSonido(d, id, M)[0],
        () => O.agregarPista(d, (["texto", "video", "sonido", "musica"] as const)[azar(4)]!)[0], () => O.quitarPista(d, d.pistas[azar(d.pistas.length)]!.id), () => O.cambiar(d, id, { entra: azar(50), sale: azar(50) }),
      ];
      const op = azar(ops.length);
      d = ops[op]!();
      expect(JSON.stringify(antes)).toBe(congelado); // deshacer depende de esto
      try {
        sano(d);
      } catch (e) {
        throw new Error(`Operación ${op}, clip ${id}, n ${n}: ${e}\n${JSON.stringify(ver(antes))}`);
      }
    }
  }
});
