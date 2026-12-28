/** Dibuja un instante de la línea de tiempo. Las mismas cuentas que servicio/editor/render.py, que hace el video final. */
import { anterior, esSonido, fin, solapado, type ClipE, type Documento, type Medios, type Texto } from "./modelo";

const FAMILIAS: Record<Texto["fuente"], string> = {
  Archivo: '"Archivo Variable"', "JetBrains Mono": '"JetBrains Mono Variable"', Arial: "Arial", Georgia: "Georgia", Impact: "Impact",
};
const letra = (t: Texto, px: number) => `${t.cursiva ? "italic " : ""}${t.negrita ? 700 : 400} ${px}px ${FAMILIAS[t.fuente]}, sans-serif`;
/** Las letras propias se cargan antes de dibujar; si no, el primer dibujo saldría con otra. */
export const cargarLetras = () =>
  document.fonts ? Promise.all(Object.values(FAMILIAS).slice(0, 2).flatMap((f) => [400, 700].map((p) => document.fonts.load(`${p} 40px ${f}`)))) : Promise.resolve([]);

/** El texto en su propio lienzo, a la medida de la imagen de salida. */
export function dibujarTexto(t: Texto, ancho: number, alto: number): HTMLCanvasElement | null {
  const px = Math.max(4, t.tamano * alto);
  const lienzo = document.createElement("canvas");
  const c = lienzo.getContext("2d");
  if (!c || !t.contenido.trim()) return null;
  c.font = letra(t, px);
  // Las líneas que no caben se parten por palabras.
  const lineas = t.contenido.split("\n").flatMap((l) => {
    const r: string[] = [];
    let actual = "";
    for (const palabra of l.split(" ")) {
      const junta = actual ? `${actual} ${palabra}` : palabra;
      if (actual && c.measureText(junta).width > ancho * 0.92) {
        r.push(actual);
        actual = palabra;
      } else actual = junta;
    }
    return [...r, actual];
  });
  const margen = Math.ceil(px * 0.35);
  const w = Math.max(...lineas.map((l) => c.measureText(l).width));
  lienzo.width = Math.min(8192, Math.ceil(w) + margen * 2);
  lienzo.height = Math.min(8192, Math.ceil(lineas.length * px * 1.2) + margen * 2);
  c.font = letra(t, px);
  c.textBaseline = "middle";
  c.textAlign = t.alinear;
  c.lineJoin = "round";
  if (t.fondo) {
    c.fillStyle = t.fondo;
    c.beginPath();
    c.roundRect(0, 0, lienzo.width, lienzo.height, px * 0.15);
    c.fill();
  }
  const x = t.alinear === "left" ? margen : t.alinear === "right" ? lienzo.width - margen : lienzo.width / 2;
  lineas.forEach((l, i) => {
    const y = margen + (i + 0.5) * px * 1.2;
    if (t.contorno) {
      c.lineWidth = px * 0.12;
      c.strokeStyle = "#000000";
      c.strokeText(l, x, y);
    }
    c.fillStyle = t.color;
    c.fillText(l, x, y);
  });
  return lienzo;
}

export function medidaSalida(d: Documento, resolucion: string): [number, number] {
  if (resolucion === "original") return [d.ancho, d.alto];
  const lado = Number(resolucion);
  const par = (n: number) => Math.max(2, redondear(n / 2) * 2);
  return d.ancho >= d.alto ? [par((d.ancho * lado) / d.alto), lado] : [lado, par((d.alto * lado) / d.ancho)];
}
/** Como round() de Python: los medios van al par. */
const redondear = (n: number) => (Math.abs((n % 1) - 0.5) < 1e-9 ? 2 * Math.round(n / 2) : Math.round(n));

export function tamanoClip(c: ClipE, w: number, h: number, W: number, H: number): [number, number] {
  const cw = w * (1 - c.recorte[0] - c.recorte[2]);
  const ch = h * (1 - c.recorte[1] - c.recorte[3]);
  const f = Math.min(W / cw, H / ch) * c.escala;
  return [cw * f, ch * f];
}

const rampa = (n: number, desde: number, cuanto: number) => (cuanto <= 0 ? 1 : Math.min(1, Math.max(0, (n - desde) / cuanto)));

/** Lo que afecta al clip `c` en el fotograma `n` del proyecto. `dx` va en anchos de imagen. */
export function momento(d: Documento, c: ClipE, n: number, tapa: (encima: ClipE, debajo: ClipE) => boolean = () => true): { alfa: number; dx: number; sonido: number } {
  const k = n - c.inicio;
  const propio = (c.entra ? rampa(k, 0, c.entra) : 1) * (c.sale ? 1 - rampa(k, c.dura - c.sale, c.sale) : 1);
  let alfa = propio;
  let sonido = propio;
  let dx = 0;
  if (c.transicion !== "corte") {
    const antes = anterior(d, c);
    const cruce = antes ? fin(antes) - c.inicio : 0;
    if (cruce > 0) {
      const p = c.transicion === "negro" ? rampa(k, cruce / 2, cruce / 2) : rampa(k, 0, cruce);
      sonido *= p;
      if (c.transicion === "deslizar") dx += 1 - p;
      else alfa *= p;
    }
  }
  const sig = solapado(d, c);
  if (sig) {
    const cruce = fin(c) - sig.inicio;
    const p = rampa(k, c.dura - cruce, sig.transicion === "negro" ? cruce / 2 : cruce);
    sonido *= 1 - p;
    if (sig.transicion === "deslizar") dx -= p;
    else if (sig.transicion === "negro" || !tapa(sig, c)) alfa *= 1 - p;
  }
  return { alfa, dx, sonido };
}

export type Imagen = { fuente: CanvasImageSource; ancho: number; alto: number };

/** `imagenDe` da el fotograma o el texto de cada clip, o null si aún no está listo. */
export function componer(ctx: CanvasRenderingContext2D, d: Documento, medios: Medios, n: number, imagenDe: (c: ClipE) => Imagen | null): void {
  const { width: W, height: H } = ctx.canvas;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.filter = "none";
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, W, H);
  const real = (c: ClipE) => tamanoClip(c, medios[c.medio!]?.ancho ?? W, medios[c.medio!]?.alto ?? H, W, H);
  const lados = (t: number, w: number, eje: number) => [Math.max(0, t / 2 + eje * t - w / 2), Math.min(t, t / 2 + eje * t + w / 2)] as const;
  const tapa = (b: ClipE, a: ClipE) => {
    if (b.texto || a.texto) return false;
    if (b.giro || a.giro || b.opacidad < 1) return false;
    const [bw, bh] = real(b);
    const [aw, ah] = real(a);
    const cubre = (x: readonly [number, number], y: readonly [number, number]) => x[0] <= y[0] + 1 && x[1] >= y[1] - 1;
    return cubre(lados(W, bw, b.x), lados(W, aw, a.x)) && cubre(lados(H, bh, b.y), lados(H, ah, a.y));
  };
  for (const p of [...d.pistas].reverse()) {
    if (p.oculta || esSonido(p.tipo)) continue;
    for (const c of d.clips.filter((x) => x.pista === p.id && x.inicio <= n && fin(x) > n).sort((a, b) => a.inicio - b.inicio)) {
      const { alfa, dx } = momento(d, c, n, tapa);
      const img = alfa > 0 ? imagenDe(c) : null;
      if (!img) continue;
      ctx.setTransform(1, 0, 0, 1, W * (0.5 + c.x + dx), H * (0.5 + c.y));
      ctx.rotate((c.giro * Math.PI) / 180);
      ctx.globalAlpha = alfa * c.opacidad;
      if (c.texto) {
        ctx.drawImage(img.fuente, -img.ancho / 2, -img.alto / 2, img.ancho, img.alto);
        continue;
      }
      ctx.filter = c.brillo === 1 && c.contraste === 1 && c.saturacion === 1 ? "none" : `brightness(${c.brillo}) contrast(${c.contraste}) saturate(${c.saturacion})`;
      const [w, h] = real(c);
      const [i, a, de, ab] = c.recorte;
      ctx.drawImage(img.fuente, img.ancho * i, img.alto * a, img.ancho * (1 - i - de), img.alto * (1 - a - ab), -w / 2, -h / 2, w, h);
      ctx.filter = "none";
    }
  }
}
