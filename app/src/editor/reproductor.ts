/** Reproduce la línea de tiempo con las copias ligeras: un reloj común manda y cada archivo lo sigue. */
import { componer, dibujarTexto, momento, tamanoClip, type Imagen } from "./dibujo";
import { conVoz, tramosDeVoz, type Tramo } from "./mezcla";
import { esSonido, fin, ritmo, total, type ClipE, type Documento, type Medios } from "./modelo";

const ANTES = 2; // segundos de adelanto para abrir lo que viene
const DESFASE = 0.08;

interface Pieza {
  el: HTMLVideoElement;
  url: string;
  volumen?: GainNode;
}

export class Reproductor {
  cuadro = 0;
  sonando = false;
  private doc: Documento | null = null;
  private medios: Medios = {};
  private voz: Tramo[] = [];
  private piezas = new Map<number, Pieza>();
  private textos = new Map<number, { clave: string; img: Imagen | null }>();
  private reloj = 0;
  private ultimo = 0;
  private pedido = 0;
  private audio: AudioContext | null = null;
  private salida: GainNode | null = null;
  private volumen = 1;
  private oyentes = new Set<(n: number, sonando: boolean) => void>();

  constructor(private readonly lienzo: HTMLCanvasElement, private readonly direccion: (ruta: string) => string) {}

  escuchar(f: (n: number, sonando: boolean) => void): () => void {
    this.oyentes.add(f);
    f(this.cuadro, this.sonando);
    return () => void this.oyentes.delete(f);
  }
  private avisar() {
    for (const f of this.oyentes) f(this.cuadro, this.sonando);
  }

  poner(doc: Documento, medios: Medios) {
    const fps = this.doc?.fps;
    this.doc = doc;
    this.medios = medios;
    this.voz = tramosDeVoz(doc, medios);
    const e = Math.min(1, 960 / Math.max(doc.ancho, doc.alto));
    const [w, h] = [Math.round(doc.ancho * e), Math.round(doc.alto * e)];
    if (this.lienzo.width !== w || this.lienzo.height !== h) Object.assign(this.lienzo, { width: w, height: h });
    if (fps && fps !== doc.fps) this.cuadro = Math.round((this.cuadro / ritmo(fps)) * ritmo(doc.fps));
    for (const id of this.piezas.keys()) if (!doc.clips.some((c) => c.id === id)) this.soltar(id);
    this.ir(Math.min(this.cuadro, total(doc)), false);
  }

  /** `cortar`: un salto pedido por la persona detiene la espera de lo que sonaba. */
  ir(n: number, cortar = true) {
    if (!this.doc) return;
    this.cuadro = Math.max(0, Math.min(Math.round(n), total(this.doc)));
    this.reloj = this.cuadro / ritmo(this.doc.fps);
    this.ultimo = performance.now();
    if (cortar && this.sonando) for (const p of this.piezas.values()) p.el.pause();
    this.colocar();
    this.dibujar();
    this.avisar();
  }

  reproducir() {
    if (!this.doc || !total(this.doc)) return;
    if (this.cuadro >= total(this.doc)) this.ir(0);
    if (!this.audio && typeof AudioContext !== "undefined") {
      this.audio = new AudioContext();
      this.salida = this.audio.createGain();
      this.salida.gain.value = this.volumen;
      this.salida.connect(this.audio.destination);
    }
    void this.audio?.resume();
    for (const p of this.piezas.values()) this.conectar(p);
    this.sonando = true;
    this.ultimo = performance.now();
    this.avisar();
    cancelAnimationFrame(this.pedido);
    this.pedido = requestAnimationFrame(this.paso);
  }
  pausar() {
    if (!this.sonando) return;
    this.sonando = false;
    cancelAnimationFrame(this.pedido);
    for (const p of this.piezas.values()) p.el.pause();
    this.ir(this.cuadro);
  }
  ponerVolumen(v: number) {
    this.volumen = v;
    if (this.salida) this.salida.gain.value = v;
  }
  cerrar() {
    this.sonando = false;
    cancelAnimationFrame(this.pedido);
    for (const id of [...this.piezas.keys()]) this.soltar(id);
    void this.audio?.close();
    this.audio = null;
  }

  private soltar(id: number) {
    const p = this.piezas.get(id)!;
    p.el.pause();
    p.volumen?.disconnect();
    p.el.removeAttribute("src");
    p.el.load();
    this.piezas.delete(id);
  }
  private conectar(p: Pieza) {
    if (!this.audio || p.volumen) return;
    p.volumen = this.audio.createGain();
    p.volumen.gain.value = 0;
    this.audio.createMediaElementSource(p.el).connect(p.volumen).connect(this.salida!);
  }
  private posicion(c: ClipE, t: number) {
    const f = ritmo(this.doc!.fps);
    const propio = Math.min(60, ritmo(this.medios[c.medio!]?.fps ?? "30"));
    const k = Math.max(0, t - c.inicio / f);
    // Medio fotograma más: se muestra el fotograma más cercano, igual que al exportar.
    return Math.min(c.desde + k * c.velocidad + (this.sonando ? 0 : 0.5 / propio), Math.max(0, (this.medios[c.medio!]?.duracion ?? 0) - 0.5 / propio));
  }

  /** Abre lo que se necesita, cierra lo que quedó lejos y pone cada archivo en su sitio. */
  private colocar(): boolean {
    const d = this.doc!;
    const f = ritmo(d.fps);
    const pistas = new Map(d.pistas.map((p) => [p.id, p]));
    let listo = true;
    const hacenFalta = new Set<number>();
    for (const c of d.clips) {
      const l = c.medio ? this.medios[c.medio]?.ligera : undefined;
      if (l?.estado !== "lista" || !l.url || c.inicio / f > this.reloj + ANTES || fin(c) / f <= this.reloj) continue;
      const url = this.direccion(l.url);
      hacenFalta.add(c.id);
      let p = this.piezas.get(c.id);
      if (p && p.url !== url) {
        this.soltar(c.id);
        p = undefined;
      }
      if (!p) {
        const el = document.createElement("video");
        el.crossOrigin = "anonymous";
        el.preload = "auto";
        el.playsInline = true;
        el.src = url;
        // Al terminar de saltar, se dibuja; si el cursor siguió moviéndose, se salta otra vez.
        el.onseeked = el.onloadeddata = () => {
          if (!this.sonando && this.doc) {
            this.colocar();
            this.dibujar();
          }
        };
        p = { el, url };
        this.piezas.set(c.id, p);
        if (this.audio) this.conectar(p);
      }
      const { el } = p;
      const activo = c.inicio / f <= this.reloj;
      const debe = this.posicion(c, this.reloj);
      if (el.playbackRate !== c.velocidad) el.playbackRate = c.velocidad;
      const pista = pistas.get(c.pista)!;
      if (p.volumen) p.volumen.gain.value = activo && this.sonando && !c.mudo && !pista.muda ? momento(d, c, this.reloj * f).sonido * c.volumen * pista.volumen * (pista.tipo === "musica" ? conVoz(this.voz, pista.baja, this.reloj) : 1) : 0;
      if (el.readyState === 0) {
        listo &&= !activo;
        continue;
      }
      const lejos = Math.abs(el.currentTime - debe);
      if (this.sonando && activo) {
        if (el.seeking || el.readyState < 3) listo = false;
        else if (lejos > DESFASE * Math.max(1, c.velocidad) && !el.ended) {
          el.currentTime = debe;
          listo = false;
        } else if (el.paused && !el.ended) void el.play().catch(() => {});
      } else {
        if (!el.paused) el.pause();
        if (!el.seeking && lejos > 0.002) el.currentTime = debe;
      }
    }
    for (const id of [...this.piezas.keys()]) if (!hacenFalta.has(id)) this.soltar(id);
    return listo;
  }

  private paso = () => {
    if (!this.sonando || !this.doc) return;
    const ahora = performance.now();
    const listo = this.colocar();
    // Si falta un archivo, el reloj espera con todos: así nada se descoloca.
    if (listo) this.reloj += Math.min(0.25, (ahora - this.ultimo) / 1000);
    else for (const p of this.piezas.values()) if (!p.el.paused && !p.el.seeking) p.el.pause();
    this.ultimo = ahora;
    const f = ritmo(this.doc.fps);
    const n = Math.floor(this.reloj * f + 1e-6);
    if (n >= total(this.doc)) {
      this.cuadro = total(this.doc);
      this.pausar();
      return;
    }
    this.cuadro = n;
    this.dibujar();
    this.avisar();
    this.pedido = requestAnimationFrame(this.paso);
  };

  redibujar = () => {
    this.textos.clear();
    this.dibujar();
  };
  private dibujar() {
    const ctx = this.lienzo.getContext("2d");
    if (!ctx || !this.doc) return;
    const d = this.doc;
    // Al final del todo se queda el último fotograma, no un negro.
    const n = Math.min(this.cuadro, Math.max(0, total(d) - 1));
    componer(ctx, d, this.medios, n, (c) => {
      if (c.texto) return this.texto(c);
      const el = this.piezas.get(c.id)?.el;
      return el && el.readyState >= 2 ? { fuente: el, ancho: el.videoWidth, alto: el.videoHeight } : null;
    });
  }
  private texto(c: ClipE): Imagen | null {
    const { width, height } = this.lienzo;
    const clave = JSON.stringify([c.texto, width, height]);
    const t = this.textos.get(c.id);
    if (t?.clave === clave) return t.img;
    const l = dibujarTexto(c.texto!, width, height);
    const img = l && { fuente: l, ancho: l.width, alto: l.height };
    this.textos.set(c.id, { clave, img });
    if (this.textos.size > 60) this.textos.delete(this.textos.keys().next().value!); // con miles de subtítulos llenarían la memoria
    return img;
  }
  /** El clip que se ve en un punto del lienzo, de arriba abajo. */
  enPunto(x: number, y: number): number | null {
    const d = this.doc;
    if (!d) return null;
    const { width: W, height: H } = this.lienzo;
    for (const p of d.pistas) {
      if (p.oculta || esSonido(p.tipo)) continue;
      const c = d.clips.filter((k) => k.pista === p.id && k.inicio <= this.cuadro && fin(k) > this.cuadro).sort((a, b) => b.inicio - a.inicio)[0];
      if (!c) continue;
      const m = c.medio ? this.medios[c.medio] : undefined;
      const t = c.texto ? this.texto(c) : null;
      const [w, h] = t ? [t.ancho, t.alto] : tamanoClip(c, m?.ancho ?? W, m?.alto ?? H, W, H);
      const a = (-c.giro * Math.PI) / 180;
      const [dx, dy] = [x - W * (0.5 + c.x), y - H * (0.5 + c.y)];
      if (Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) <= w / 2 && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) <= h / 2) return c.id;
    }
    return null;
  }
  /** Para las pruebas: ¿está dibujado todo lo que se ve? */
  get asentado(): boolean {
    const d = this.doc!;
    const f = ritmo(d.fps);
    return d.clips.every((c) => {
      if (!c.medio || esSonido(d.pistas.find((p) => p.id === c.pista)!.tipo) || c.inicio > this.cuadro || fin(c) <= this.cuadro) return true;
      const el = this.piezas.get(c.id)?.el;
      return !!el && !el.seeking && el.readyState >= 2 && Math.abs(el.currentTime - this.posicion(c, this.cuadro / f)) < 0.01;
    });
  }
}
