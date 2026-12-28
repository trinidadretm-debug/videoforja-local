/** Todas las ediciones de la línea de tiempo. Funciones puras: reciben un documento y devuelven otro. */
import type { Medio, PiezaUnion, Subtitulo, Transicion } from "../servicio/tipos";
import { anterior, enPista, esSonido, fin, ritmo, solapado, tipoDe, total, vacio, type ClipE, type Documento, type Medios, type Pista, type Texto, type TipoPista } from "./modelo";

const nuevoId = (xs: { id: number }[]) => xs.reduce((n, x) => Math.max(n, x.id), 0) + 1;
const poner = (d: Documento, id: number, c: Partial<ClipE>): Documento => ({ ...d, clips: d.clips.map((x) => (x.id === id ? { ...x, ...c } : x)) });
const clip = (d: Documento, id: number) => d.clips.find((c) => c.id === id);
const limitar = (n: number, a: number, b: number) => Math.min(Math.max(n, a), Math.max(a, b));

/** Deja cada pista sin solapes que no sean una transición, empujando a la derecha lo que haga falta. */
export function ordenar(d: Documento): Documento {
  const cambios = new Map<number, ClipE>();
  for (const p of d.pistas) {
    let previo: ClipE | undefined;
    let empuje = 0;
    for (const c of enPista(d, p.id)) {
      let n = { ...c, inicio: c.inicio + empuje };
      const cruce = previo ? fin(previo) - n.inicio : 0;
      if (n.transicion !== "corte" && cruce <= 0) n.transicion = "corte";
      if (cruce > 0 && (n.transicion === "corte" || cruce > Math.min(previo!.dura, n.dura) / 2)) {
        empuje += cruce;
        n = { ...n, inicio: n.inicio + cruce, transicion: "corte" };
      }
      n.entra = Math.min(n.entra, n.dura);
      n.sale = Math.min(n.sale, n.dura - n.entra);
      if ((Object.keys(n) as (keyof ClipE)[]).some((k) => n[k] !== c[k])) cambios.set(c.id, n);
      previo = n;
    }
  }
  return cambios.size ? { ...d, clips: d.clips.map((c) => cambios.get(c.id) ?? c) } : d;
}

const libre = (d: Documento, pista: number, inicio: number, dura: number, sin?: number) =>
  inicio >= 0 && !d.clips.some((c) => c.pista === pista && c.id !== sin && c.inicio < inicio + dura && fin(c) > inicio);

/** El sitio libre más cercano al pedido. */
export function hueco(d: Documento, pista: number, inicio: number, dura: number, sin?: number): number {
  const en = Math.max(0, inicio);
  if (libre(d, pista, en, dura, sin)) return en;
  return enPista(d, pista).filter((c) => c.id !== sin).flatMap((c) => [fin(c), c.inicio - dura])
    .filter((x) => libre(d, pista, x, dura, sin)).sort((a, b) => Math.abs(a - en) - Math.abs(b - en))[0]!;
}

/** Mueve lo que empieza en `desde` o después. En las otras pistas, solo si cabe: lo que no cabe se queda donde está. */
function desplazar(d: Documento, desde: number, cuanto: number, pista: number, otras: boolean): Documento {
  if (!cuanto) return d;
  let r = d;
  for (const p of d.pistas) {
    if (p.id !== pista && !otras) continue;
    const mueve = (c: ClipE) => c.pista === p.id && c.inicio >= desde;
    const tope = Math.max(0, ...d.clips.filter((c) => c.pista === p.id && !mueve(c)).map(fin));
    const primero = Math.min(...d.clips.filter(mueve).map((c) => c.inicio));
    if (p.id !== pista && cuanto < 0 && primero + cuanto < Math.min(tope, primero)) continue;
    r = { ...r, clips: r.clips.map((c) => (mueve(c) ? { ...c, inicio: Math.max(0, c.inicio + cuanto) } : c)) };
  }
  return r;
}

export function agregarPista(d: Documento, tipo: TipoPista, voz = false): [Documento, number] {
  const orden: TipoPista[] = ["subtitulos", "texto", "video", "sonido", "musica"];
  const nueva: Pista = { id: nuevoId(d.pistas), tipo, volumen: 1, muda: false, oculta: false, voz, baja: 0.3 };
  const i = d.pistas.findIndex((p) => orden.indexOf(p.tipo) >= orden.indexOf(tipo));
  const pistas = [...d.pistas];
  pistas.splice(i < 0 ? pistas.length : i, 0, nueva); // la nueva queda por encima de las de su tipo
  return [{ ...d, pistas }, nueva.id];
}
/** Siempre queda una de cada tipo, salvo la de subtítulos. */
export const puedeQuitarse = (d: Documento, p: Pista) => p.tipo === "subtitulos" || d.pistas.filter((x) => x.tipo === p.tipo).length > 1;
export function quitarPista(d: Documento, id: number): Documento {
  const p = d.pistas.find((x) => x.id === id);
  if (!p || !puedeQuitarse(d, p)) return d;
  return { ...d, pistas: d.pistas.filter((x) => x.id !== id), clips: d.clips.filter((c) => c.pista !== id) };
}
export const cambiarPista = (d: Documento, id: number, c: Partial<Pista>): Documento => ({ ...d, pistas: d.pistas.map((p) => (p.id === id ? { ...p, ...c } : p)) });

function pistaLibre(d: Documento, tipo: TipoPista, inicio: number, dura: number, voz = false): [Documento, number] {
  const p = d.pistas.filter((x) => x.tipo === tipo && x.voz === voz).reverse().find((x) => libre(d, x.id, inicio, dura));
  return p ? [d, p.id] : agregarPista(d, tipo, voz);
}
function base(d: Documento, c: Partial<ClipE> & Pick<ClipE, "pista" | "inicio" | "dura">): ClipE {
  return {
    id: nuevoId(d.clips), medio: null, desde: 0, velocidad: 1, volumen: 1, mudo: false, entra: 0, sale: 0, transicion: "corte", recorte: [0, 0, 0, 0],
    giro: 0, escala: 1, x: 0, y: 0, brillo: 1, contraste: 1, saturacion: 1, opacidad: 1, texto: null, ...c,
  };
}
const cuadros = (d: Documento, segundos: number) => Math.max(1, Math.round(segundos * ritmo(d.fps) + 1e-6));

/** El primer video decide la forma y la velocidad del proyecto. */
function tomarFormato(d: Documento, m: Medio): Documento {
  if (d.clips.length || m.tipo === "sonido") return d;
  const f = ritmo(m.fps!);
  const e = Math.min(1, 4096 / Math.max(m.ancho!, m.alto!));
  const par = (n: number) => Math.max(64, Math.round((n * e) / 2) * 2);
  return { ...d, ancho: par(m.ancho!), alto: par(m.alto!), fps: f > 60 ? "60" : f < 1 ? "24" : m.fps! };
}
export const agregarABiblioteca = (d: Documento, ids: number[]): Documento => {
  const nuevos = ids.filter((x) => !d.biblioteca.includes(x));
  return nuevos.length ? { ...d, biblioteca: [...d.biblioteca, ...new Set(nuevos)] } : d;
};
/** Los videos van al final de la pista principal; los sonidos, donde está el cursor. */
export function insertar(d0: Documento, m: Medio, cursor: number): [Documento, number] {
  let d = tomarFormato(agregarABiblioteca(d0, [m.id]), m);
  const dura = cuadros(d, m.duracion);
  let pista: number;
  let inicio = cursor;
  if (m.tipo === "sonido") [d, pista] = pistaLibre(d, "musica", inicio, dura);
  else {
    pista = d.pistas.filter((p) => p.tipo === "video").at(-1)!.id;
    inicio = enPista(d, pista).reduce((n, c) => Math.max(n, fin(c)), 0);
  }
  const c = base(d, { pista, inicio, dura, medio: m.id });
  return [{ ...d, clips: [...d.clips, c] }, c.id];
}
export const TEXTO: Texto = { contenido: "Título", fuente: "Archivo", tamano: 0.1, color: "#ffffff", fondo: null, contorno: true, negrita: true, cursiva: false, alinear: "center" };
export function agregarTexto(d0: Documento, cursor: number): [Documento, number] {
  const dura = cuadros(d0, 3);
  const [d, pista] = pistaLibre(d0, "texto", cursor, dura);
  const c = base(d, { pista, inicio: cursor, dura, texto: TEXTO, y: 0.3 });
  return [{ ...d, clips: [...d.clips, c] }, c.id];
}

/** Una voz creada va donde está el cursor, en una pista marcada como voz. */
export function insertarVoz(d0: Documento, m: Medio, cursor: number): [Documento, number] {
  const dura = cuadros(d0, m.duracion);
  const [d, pista] = pistaLibre(agregarABiblioteca(d0, [m.id]), "sonido", cursor, dura, true);
  const c = base(d, { pista, inicio: cursor, dura, medio: m.id });
  return [{ ...d, clips: [...d.clips, c] }, c.id];
}

// --- subtítulos: una pista propia, y un mismo aspecto para todos ---
export const pistaSubtitulos = (d: Documento) => d.pistas.find((p) => p.tipo === "subtitulos");
export const subtitulos = (d: Documento): ClipE[] => {
  const p = pistaSubtitulos(d);
  return p ? enPista(d, p.id) : [];
};
type Aspecto = Pick<ClipE, "x" | "y"> & { texto: Texto };
export function aspectoSubtitulos(d: Documento): Aspecto {
  const c = subtitulos(d)[0];
  return c
    ? { x: c.x, y: c.y, texto: c.texto! }
    : { x: 0, y: 0.38, texto: { contenido: "", fuente: "Archivo", tamano: d.ancho > d.alto ? 0.055 : 0.04, color: "#ffffff", fondo: null, contorno: true, negrita: true, cursiva: false, alinear: "center" } };
}
/** Cambia el aspecto de todos a la vez; cada uno conserva su texto. */
export function cambiarAspecto(d: Documento, c: Partial<Pick<ClipE, "x" | "y">> & { texto?: Partial<Texto> }): Documento {
  const p = pistaSubtitulos(d);
  if (!p) return d;
  const { texto, ...sitio } = c;
  return { ...d, clips: d.clips.map((x) => (x.pista === p.id ? { ...x, ...sitio, texto: { ...x.texto!, ...texto, contenido: x.texto!.contenido } } : x)) };
}
/** Sustituye los subtítulos. Lo que pasa del final del montaje se recorta o se deja fuera. */
export function ponerSubtitulos(d0: Documento, lista: Subtitulo[]): Documento {
  const f = ritmo(d0.fps);
  const { texto, x, y } = aspectoSubtitulos(d0);
  let d = d0;
  let pista = pistaSubtitulos(d)?.id;
  if (pista === undefined) [d, pista] = agregarPista(d, "subtitulos");
  d = { ...d, clips: d.clips.filter((c) => c.pista !== pista) };
  const tope = total(d) || Infinity;
  const primero = nuevoId(d.clips);
  const nuevos: ClipE[] = [];
  for (const s of [...lista].sort((a, b) => a.desde - b.desde)) {
    const inicio = Math.round(s.desde * f);
    const final = Math.min(tope, Math.max(inicio + 1, Math.round(s.hasta * f)));
    if (inicio >= tope) continue;
    const previo = nuevos.at(-1);
    if (previo && previo.inicio === inicio) {
      previo.texto = { ...previo.texto!, contenido: `${previo.texto!.contenido}\n${s.texto}`.slice(0, 500) };
      previo.dura = Math.max(previo.dura, final - inicio);
      continue;
    }
    if (previo && fin(previo) > inicio) previo.dura = inicio - previo.inicio;
    nuevos.push(base(d, { id: primero + nuevos.length, pista, inicio, dura: final - inicio, x, y, texto: { ...texto, contenido: s.texto.slice(0, 500) } }));
  }
  return { ...d, clips: [...d.clips, ...nuevos] };
}
/** Uno nuevo en el cursor, o en el hueco más cercano. */
export function agregarSubtitulo(d0: Documento, cursor: number): [Documento, number] {
  const { texto, x, y } = aspectoSubtitulos(d0);
  const p = pistaSubtitulos(d0);
  const [d, pista] = p ? [d0, p.id] : agregarPista(d0, "subtitulos");
  const sig = enPista(d, pista).find((c) => fin(c) > cursor);
  const dura = sig && sig.inicio > cursor ? Math.min(cuadros(d, 2), sig.inicio - cursor) : cuadros(d, 2);
  const c = base(d, { pista, inicio: hueco(d, pista, cursor, dura), dura, x, y, texto: { ...texto, contenido: "" } });
  return [{ ...d, clips: [...d.clips, c] }, c.id];
}
export function juntarSiguiente(d: Documento, id: number): Documento {
  const c = clip(d, id);
  const sig = c && enPista(d, c.pista).find((x) => x.inicio > c.inicio);
  if (!c?.texto || !sig?.texto) return d;
  const contenido = `${c.texto.contenido} ${sig.texto.contenido}`.trim().slice(0, 500);
  const r = poner(d, id, { dura: fin(sig) - c.inicio, sale: 0, texto: { ...c.texto, contenido } });
  return { ...r, clips: r.clips.filter((x) => x.id !== sig.id) };
}
export const comoLista = (d: Documento): Subtitulo[] =>
  subtitulos(d).filter((c) => c.texto!.contenido.trim()).map((c) => ({ desde: c.inicio / ritmo(d.fps), hasta: fin(c) / ritmo(d.fps), texto: c.texto!.contenido }));

const compatible = (a: TipoPista, b: TipoPista) => a === b || (esSonido(a) && esSonido(b));
export function mover(d: Documento, id: number, inicio: number, pista?: number): Documento {
  const c = clip(d, id);
  if (!c) return d;
  const p = pista !== undefined && compatible(tipoDe(d, c), d.pistas.find((x) => x.id === pista)?.tipo ?? "texto") ? pista : c.pista;
  if (p === c.pista && inicio === c.inicio) return d;
  return ordenar(poner(d, id, { pista: p, inicio: hueco(d, p, inicio, c.dura, id), transicion: "corte" }));
}
export function recortarInicio(d: Documento, id: number, inicio: number): Documento {
  const c = clip(d, id);
  if (!c) return d;
  const previo = anterior(d, c);
  const f = ritmo(d.fps);
  const sig = solapado(d, c);
  let min = c.transicion !== "corte" ? c.inicio : previo ? fin(previo) : 0;
  if (c.medio) min = Math.max(min, c.inicio - Math.floor((c.desde * f) / c.velocidad + 1e-6));
  const max = sig ? sig.inicio - (fin(c) - sig.inicio) : fin(c) - 1;
  const n = limitar(Math.round(inicio), min, max);
  return n === c.inicio ? d : ordenar(poner(d, id, { inicio: n, dura: fin(c) - n, desde: c.medio ? Math.max(0, c.desde + ((n - c.inicio) * c.velocidad) / f) : 0 }));
}
export function recortarFin(d: Documento, id: number, final: number, medios: Medios): Documento {
  const c = clip(d, id);
  if (!c) return d;
  const sig = enPista(d, c.pista).find((x) => x.inicio > c.inicio);
  let max = !sig ? Infinity : sig.transicion !== "corte" ? fin(c) : sig.inicio;
  const m = c.medio ? medios[c.medio] : undefined;
  if (m) max = Math.min(max, Math.max(fin(c), c.inicio + Math.round(((m.duracion - c.desde) / c.velocidad) * ritmo(d.fps))));
  const antes = anterior(d, c);
  const min = c.transicion !== "corte" && antes ? fin(antes) + (fin(antes) - c.inicio) : c.inicio + 1;
  const n = limitar(Math.round(final), min, max);
  return n === fin(c) ? d : ordenar(poner(d, id, { dura: n - c.inicio }));
}
/** Divide en el cursor. Devuelve el mismo documento si ahí no se puede. */
export function dividir(d: Documento, id: number, en: number): Documento {
  const c = clip(d, id);
  const antes = c && anterior(d, c);
  const sig = c && solapado(d, c);
  if (!c || en <= Math.max(c.inicio, antes && c.transicion !== "corte" ? fin(antes) : 0) || en >= Math.min(fin(c), sig?.inicio ?? Infinity)) return d;
  const k = en - c.inicio;
  const b = { ...c, id: nuevoId(d.clips), inicio: en, dura: c.dura - k, desde: c.medio ? c.desde + (k * c.velocidad) / ritmo(d.fps) : 0, entra: 0, transicion: "corte" as const };
  return ordenar({ ...poner(d, id, { dura: k, sale: 0 }), clips: [...poner(d, id, { dura: k, sale: 0 }).clips, b] });
}
export function duplicar(d: Documento, id: number): [Documento, number] {
  const c = clip(d, id);
  if (!c) return [d, id];
  const copia = { ...c, id: nuevoId(d.clips), inicio: fin(c), transicion: "corte" as const };
  const sig = enPista(d, c.pista).find((x) => x.inicio > c.inicio);
  const r = sig && sig.inicio < fin(copia) ? desplazar(d, sig.inicio, fin(copia) - sig.inicio, c.pista, false) : d;
  return [ordenar({ ...r, clips: [...r.clips, copia] }), copia.id];
}
/** `juntar` cierra el hueco y arrastra también lo que va después en las otras pistas. */
export function borrar(d: Documento, id: number, juntar = false): Documento {
  const c = clip(d, id);
  if (!c) return d;
  const r = { ...d, clips: d.clips.filter((x) => x.id !== id) };
  const sig = enPista(d, c.pista).find((x) => x.inicio > c.inicio);
  if (!juntar || !sig) return ordenar(r);
  const antes = anterior(d, c);
  const hasta = Math.max(c.inicio, antes ? fin(antes) : 0);
  return ordenar(desplazar(r, sig.inicio, -(Math.min(sig.inicio, fin(c)) - hasta), c.pista, true));
}
/** Cambia el clip de sitio con su vecino. */
export function intercambiar(d: Documento, id: number, hacia: -1 | 1): Documento {
  const c = clip(d, id);
  if (!c) return d;
  const fila = enPista(d, c.pista);
  const i = fila.indexOf(c);
  const [a, b] = hacia < 0 ? [fila[i - 1], c] : [c, fila[i + 1]];
  if (!a || !b) return d;
  const separa = b.inicio - fin(a);
  const r = desplazar(d, b.inicio + 1, Math.max(0, -separa), c.pista, false);
  return ordenar(poner(poner(r, b.id, { inicio: a.inicio, transicion: "corte" }), a.id, { inicio: a.inicio + b.dura + Math.max(0, separa), transicion: "corte" }));
}
/** Une este clip con el anterior. Al solaparse, todo lo que va después se adelanta. */
export function ponerTransicion(d: Documento, id: number, tipo: Transicion, segundos: number): Documento {
  const c = clip(d, id);
  const antes = c && anterior(d, c);
  if (!c || !antes || fin(antes) < c.inicio) return d;
  const cruce = tipo === "corte" ? 0 : Math.min(cuadros(d, segundos), Math.floor(Math.min(antes.dura, c.dura) / 2));
  const r = desplazar(d, c.inicio, fin(antes) - c.inicio - cruce, c.pista, true);
  return ordenar(poner(r, id, { transicion: cruce ? tipo : "corte" }));
}
export const puedeTransicion = (d: Documento, c: ClipE) => {
  const a = anterior(d, c);
  return !!a && fin(a) >= c.inicio;
};
export const cruceDe = (d: Documento, c: ClipE) => (c.transicion === "corte" ? 0 : Math.max(0, fin(anterior(d, c)!) - c.inicio));
export function cambiarVelocidad(d: Documento, id: number, v: number, medios: Medios): Documento {
  const c = clip(d, id);
  if (!c || !c.medio) return d;
  const velocidad = limitar(v, 0.25, 4);
  const f = ritmo(d.fps);
  const tope = Math.round((((medios[c.medio]?.duracion ?? Infinity) - c.desde) / velocidad) * f);
  const dura = Math.max(1, Math.min(tope, Math.round((c.dura * c.velocidad) / velocidad)));
  const sig = enPista(d, c.pista).find((x) => x.inicio > c.inicio);
  const r = sig && sig.inicio <= fin(c) ? desplazar(d, sig.inicio, dura - c.dura, c.pista, false) : d;
  return ordenar(poner(r, id, { velocidad, dura }));
}
/** El sonido pasa a una pista propia y el video queda en silencio. */
export function separarSonido(d: Documento, id: number, medios: Medios): [Documento, number] {
  const c = clip(d, id);
  if (!c || !c.medio || c.mudo || tipoDe(d, c) !== "video" || !medios[c.medio]?.con_sonido) return [d, id];
  const [r, pista] = pistaLibre(d, "sonido", c.inicio, c.dura, d.pistas.find((p) => p.id === c.pista)!.voz);
  const s = base(r, { pista, inicio: c.inicio, dura: c.dura, medio: c.medio, desde: c.desde, velocidad: c.velocidad, volumen: c.volumen, entra: c.entra, sale: c.sale });
  return [{ ...r, clips: [...r.clips.map((x) => (x.id === id ? { ...x, mudo: true } : x)), s] }, s.id];
}
export const cambiar = (d: Documento, id: number, c: Partial<ClipE>): Documento => ordenar(poner(d, id, c));

/** Cambia forma o fotogramas por segundo; los tiempos se conservan. */
export function cambiarFormato(d: Documento, c: Partial<Pick<Documento, "ancho" | "alto" | "fps">>): Documento {
  const r = { ...d, ...c };
  if (r.fps === d.fps) return r;
  const k = ritmo(r.fps) / ritmo(d.fps);
  const en = (n: number) => Math.round(n * k);
  // Se convierten los bordes, no las duraciones: lo que estaba pegado sigue pegado.
  return ordenar({ ...r, clips: d.clips.map((x) => ({ ...x, inicio: en(x.inicio), dura: Math.max(1, en(fin(x)) - en(x.inicio)), entra: en(x.entra), sale: en(x.sale) })) });
}
/** Sustituye un archivo que se movió o cambió, sin perder las ediciones. */
export function reemplazarMedio(d: Documento, viejo: number, nuevo: Medio): Documento {
  const r = agregarABiblioteca({ ...d, biblioteca: d.biblioteca.filter((x) => x !== viejo) }, [nuevo.id]);
  const f = ritmo(d.fps);
  return ordenar({
    ...r,
    clips: r.clips.map((c) => {
      if (c.medio !== viejo) return c;
      const desde = Math.min(c.desde, Math.max(0, nuevo.duracion - 1 / f));
      return { ...c, medio: nuevo.id, desde, dura: Math.max(1, Math.min(c.dura, Math.round(((nuevo.duracion - desde) / c.velocidad) * f))) };
    }),
  });
}
/** Acerca un punto al borde de otro clip, al cursor o al comienzo. */
export function iman(d: Documento, bordes: number[], sin: number, cursor: number, alcance: number): { ajuste: number; en: number | null } {
  const puntos = [0, cursor, ...d.clips.filter((c) => c.id !== sin).flatMap((c) => [c.inicio, fin(c)])];
  let mejor = { ajuste: 0, en: null as number | null };
  let cerca = alcance + 1e-9;
  for (const b of bordes)
    for (const p of puntos)
      if (Math.abs(p - b) < cerca) {
        cerca = Math.abs(p - b);
        mejor = { ajuste: p - b, en: p };
      }
  return mejor;
}
/** Un proyecto nuevo con la lista de Unir o los clips de un video generado. */
export function desdeLista(piezas: PiezaUnion[], medios: Medios): Documento {
  let d = vacio();
  piezas.forEach((p, i) => {
    let id: number;
    [d, id] = insertar(d, medios[p.medio]!, 0);
    const previa = piezas[i - 1];
    if (previa && previa.transicion !== "corte") d = ponerTransicion(d, id, previa.transicion, previa.segundos);
  });
  return d;
}
export const cabe = (d: Documento, n: number) => limitar(Math.round(n), 0, total(d));
