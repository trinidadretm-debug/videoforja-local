import { memo, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as Puntero, type RefObject } from "react";
import { useServicio } from "../servicio/estado";
import type { Medio } from "../servicio/tipos";
import { enPista, esEscrito, esSonido, fin, nombreClip, nombrePista, ritmo, total, type ClipE, type Documento, type Medios, type Pista } from "./modelo";
import { cruceDe, iman, mover, recortarFin, recortarInicio } from "./operaciones";
import type { Reproductor } from "./reproductor";

const ALTO = { subtitulos: 48, texto: 52, video: 72, sonido: 56, musica: 56 };
const CABECERA = 200;
const REGLA = 32;
export const ZOOM = [1, 400] as const; // píxeles por segundo

export interface PropsLinea {
  doc: Documento;
  medios: Medios;
  elegido: number | null;
  elegir: (id: number | null) => void;
  pistaElegida: number | null;
  elegirPista: (id: number) => void;
  cambiarPista: (id: number, c: Partial<Pista>) => void;
  editar: (f: (d: Documento) => Documento) => void;
  reproductor: RefObject<Reproductor | null>;
  zoom: number;
  ponerZoom: (z: number) => void;
  conIman: boolean;
}

/** «1:03.5» */
export const instante = (n: number, f: number) => {
  const d = Math.floor((n / f) * 10 + 1e-6);
  return `${Math.floor(d / 600)}:${String(Math.floor(d / 10) % 60).padStart(2, "0")}.${d % 10}`;
};

const rotulo = (c: ClipE, m: Medios) =>
  `${c.medio && m[c.medio]?.disponible === false ? "Falta el archivo, " : ""}${c.mudo ? "Mudo, " : ""}${nombreClip(c, m)}${c.velocidad !== 1 ? `, ${String(c.velocidad).replace(".", ",")}x` : ""}`;

export function Linea({ doc: real, medios, elegido, elegir, pistaElegida, elegirPista, cambiarPista, editar, reproductor, zoom, ponerZoom, conIman }: PropsLinea) {
  const caja = useRef<HTMLDivElement>(null);
  const aguja = useRef<HTMLDivElement>(null);
  const [prueba, ponerPrueba] = useState<{ doc: Documento; marca: number | null } | null>(null); // cómo quedará al soltar
  const [vista, ponerVista] = useState({ x: 0, ancho: 1200 });
  const doc = prueba?.doc ?? real;
  const f = ritmo(doc.fps);
  const px = zoom / f; // píxeles por fotograma
  const largo = total(doc) * px;

  // La aguja se mueve fuera de React: cambia en cada fotograma.
  useEffect(() => {
    const r = reproductor.current;
    if (!r) return;
    return r.escuchar((n, sonando) => {
      if (aguja.current) aguja.current.style.transform = `translateX(${n * px}px)`;
      const c = caja.current;
      if (!c || !sonando) return;
      const x = n * px - c.scrollLeft;
      if (x < 0 || x > c.clientWidth - CABECERA - 60) c.scrollLeft = n * px - 60;
    });
  }, [reproductor, px]);

  useLayoutEffect(() => {
    const c = caja.current!;
    const medir = () => {
      const x = Math.floor(c.scrollLeft / 400) * 400;
      ponerVista((v) => (v.x === x && v.ancho === c.clientWidth ? v : { x, ancho: c.clientWidth }));
    };
    medir();
    c.addEventListener("scroll", medir, { passive: true });
    const o = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(medir);
    o?.observe(c);
    return () => {
      c.removeEventListener("scroll", medir);
      o?.disconnect();
    };
  }, []);

  // Ctrl + rueda acerca alrededor del ratón.
  const datos = useRef({ zoom, ponerZoom });
  datos.current = { zoom, ponerZoom };
  const ancla = useRef<{ s: number; x: number } | null>(null);
  useEffect(() => {
    const c = caja.current!;
    const rueda = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const x = e.clientX - c.getBoundingClientRect().left - CABECERA;
      const { zoom: z, ponerZoom: dar } = datos.current;
      ancla.current = { s: (c.scrollLeft + x) / z, x };
      dar(Math.min(ZOOM[1], Math.max(ZOOM[0], z * Math.exp(-e.deltaY / 400))));
    };
    c.addEventListener("wheel", rueda, { passive: false });
    return () => c.removeEventListener("wheel", rueda);
  }, []);
  useLayoutEffect(() => {
    if (ancla.current) caja.current!.scrollLeft = ancla.current.s * zoom - ancla.current.x;
    ancla.current = null;
  }, [zoom]);

  const fotogramaEn = (clientX: number) => (clientX - caja.current!.getBoundingClientRect().left - CABECERA + caja.current!.scrollLeft) / px;
  const buscar = (e: Puntero) => reproductor.current?.ir(fotogramaEn(e.clientX));

  /** Arrastra un clip o uno de sus bordes. Hasta soltar, solo se ve el resultado. */
  function arrastrar(e: Puntero<HTMLElement>, c: ClipE, que: "mover" | "inicio" | "fin") {
    if (e.button) return;
    e.stopPropagation();
    elegir(c.id);
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const scroll0 = caja.current!.scrollLeft;
    let ultimo: Documento | null = null;
    const sigue = (ev: PointerEvent) => {
      const dx = ev.clientX - x0 + caja.current!.scrollLeft - scroll0;
      const fila = document.elementsFromPoint(ev.clientX, ev.clientY).map((n) => (n as HTMLElement).closest?.("[data-pista]")).find(Boolean) as HTMLElement | undefined;
      if (!ultimo && Math.abs(dx) < 4 && (que !== "mover" || !fila || Number(fila.dataset.pista) === c.pista)) return;
      const d = Math.round(dx / px);
      const bordes = que === "mover" ? [c.inicio + d, fin(c) + d] : [(que === "inicio" ? c.inicio : fin(c)) + d];
      const i = conIman ? iman(real, bordes, c.id, reproductor.current?.cuadro ?? 0, 10 / px) : { ajuste: 0, en: null };
      const n = d + i.ajuste;
      ultimo =
        que === "mover" ? mover(real, c.id, Math.max(0, c.inicio + n), fila ? Number(fila.dataset.pista) : undefined)
        : que === "inicio" ? recortarInicio(real, c.id, c.inicio + n) : recortarFin(real, c.id, fin(c) + n, medios);
      ponerPrueba({ doc: ultimo, marca: i.en });
    };
    const acabar = (guardar: boolean) => {
      el.removeEventListener("pointermove", sigue);
      el.removeEventListener("pointerup", soltar);
      el.removeEventListener("pointercancel", cancelar);
      window.removeEventListener("keydown", tecla, true);
      ponerPrueba(null);
      const r = ultimo;
      if (guardar && r) editar(() => r);
    };
    const soltar = () => acabar(true);
    const cancelar = () => acabar(false);
    const tecla = (k: KeyboardEvent) => {
      if (k.key !== "Escape") return;
      k.stopPropagation();
      acabar(false);
    };
    el.addEventListener("pointermove", sigue);
    el.addEventListener("pointerup", soltar);
    el.addEventListener("pointercancel", cancelar);
    window.addEventListener("keydown", tecla, true);
  }

  const paso = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800].find((s) => s * zoom >= 90) ?? 3600;
  const marcas = Array.from({ length: Math.ceil((vista.ancho + 800) / (paso * zoom)) }, (_, i) => Math.floor(vista.x / (paso * zoom)) + i);
  return (
    <section aria-label="Línea de tiempo" className="min-w-0">
      <div ref={caja} data-linea tabIndex={0} className="relative max-h-[46vh] overflow-auto rounded-xl bg-panel">
        <div className="relative" style={{ width: CABECERA + Math.max(largo + 300, vista.ancho - CABECERA) }}>
          <div className="sticky top-0 z-20 flex" style={{ height: REGLA }}>
            <div className="sticky left-0 z-10 shrink-0 bg-panel" style={{ width: CABECERA }} />
            <div
              data-regla className="relative flex-1 cursor-col-resize touch-none overflow-hidden border-b border-carril bg-panel select-none"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                buscar(e);
              }}
              onPointerMove={(e) => e.buttons === 1 && buscar(e)}
            >
              {marcas.map((k) => (
                <span key={k} aria-hidden className="absolute bottom-0 h-3 border-l border-borde pl-1.5 font-mono text-xs leading-none text-suave" style={{ left: k * paso * zoom, height: 22 }}>
                  {instante(Math.round(k * paso * f), f)}
                </span>
              ))}
            </div>
          </div>
          {doc.pistas.map((p) => (
            <div key={p.id} data-pista={p.id} className="flex border-b border-carril" style={{ height: ALTO[p.tipo] }}>
              <Cabecera doc={doc} pista={p} elegida={pistaElegida === p.id} elegir={() => elegirPista(p.id)} cambiar={(c) => cambiarPista(p.id, c)} />
              <ul
                aria-label={`Clips de ${nombrePista(doc, p)}`} className={`relative flex-1 ${p.oculta || p.muda ? "opacity-45" : ""}`}
                onPointerDown={(e) => {
                  if (e.target !== e.currentTarget || e.button) return;
                  elegir(null);
                  buscar(e);
                }}
              >
                {enPista(doc, p.id).map((c) => {
                  const x = c.inicio * px;
                  if (x > vista.x + vista.ancho + 800 || fin(c) * px < vista.x - 400) return c.id === elegido ? <li key={c.id} /> : null;
                  return (
                    <li key={c.id} className="absolute inset-y-1" style={{ left: x, width: Math.max(3, c.dura * px - 1), zIndex: c.id === elegido ? 5 : 1 }}>
                      <button
                        type="button" data-clip={c.id} aria-pressed={c.id === elegido}
                        aria-label={`${rotulo(c, medios)}, empieza en ${instante(c.inicio, f)}, dura ${instante(c.dura, f)}`}
                        className={`relative block h-full w-full touch-none overflow-hidden text-left select-none ${c.dura * px < 12 ? "border-r" : "rounded-md border-2"} ${c.id === elegido ? `border-ambar ${c.dura * px < 12 ? "bg-ambar" : ""}` : "border-borde"} ${p.tipo === "texto" ? "bg-[#4a3a63]" : p.tipo === "subtitulos" ? "bg-[#5a4320]" : esSonido(p.tipo) ? "bg-[#1f4238]" : "bg-[#23384a]"}`}
                        onPointerDown={(e) => arrastrar(e, c, "mover")} onClick={() => elegir(c.id)}
                      >
                        {c.medio && <Adorno clip={c} medio={medios[c.medio]} px={px} f={f} alto={ALTO[p.tipo] - 12} desde={vista.x - 400 - x} hasta={vista.x + vista.ancho + 800 - x} imagen={p.tipo === "video"} />}
                        {c.transicion !== "corte" && <span aria-hidden className="absolute inset-y-0 left-0 border-r border-ambar bg-ambar/35" style={{ width: cruceDe(doc, c) * px }} />}
                        <span aria-hidden className="absolute top-0 left-0 max-w-full truncate rounded-br bg-hueco/85 px-1.5 text-xs leading-5">
                          {rotulo(c, medios)}
                        </span>
                        {(["inicio", "fin"] as const).map((b) => (
                          <span key={b} aria-hidden data-borde={b} onPointerDown={(e) => arrastrar(e, c, b)} className={`absolute inset-y-0 w-2.5 cursor-ew-resize ${b === "inicio" ? "left-0" : "right-0"} ${c.id === elegido ? "bg-ambar" : "hover:bg-ambar/70"} ${c.dura * px < 30 ? "hidden" : ""}`} />
                        ))}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          {prueba?.marca != null && <div aria-hidden className="pointer-events-none absolute inset-y-0 z-10 w-px bg-azul" style={{ left: CABECERA + prueba.marca * px }} />}
          <div aria-hidden className="pointer-events-none absolute inset-y-0 z-20 overflow-hidden" style={{ left: CABECERA, right: 0, clipPath: "inset(0 0 0 0)" }}>
            <div ref={aguja} data-aguja className="absolute inset-y-0 left-0 w-0.5 bg-mal">
              <span className="absolute top-0 -left-[5px] h-3 w-3 rounded-b-full bg-mal" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function Cabecera({ doc, pista: p, elegida, elegir, cambiar }: { doc: Documento; pista: Pista; elegida: boolean; elegir: () => void; cambiar: (c: Partial<Pista>) => void }) {
  const nombre = nombrePista(doc, p);
  const visual = !esSonido(p.tipo);
  return (
    <div className="sticky left-0 z-30 flex shrink-0 items-center gap-0.5 border-r border-carril bg-panel pr-1" style={{ width: CABECERA }}>
      <button type="button" aria-pressed={elegida} aria-label={`Ajustes de la pista ${nombre}`} onClick={elegir} className="h-11 min-w-0 flex-1 truncate rounded-md px-3 text-left font-semibold hover:bg-alto aria-pressed:text-ambar">
        {nombre}
      </button>
      {visual && (
        <button type="button" aria-pressed={p.oculta} aria-label={`Ocultar la pista ${nombre}`} title="Ocultar" onClick={() => cambiar({ oculta: !p.oculta })} className="grid size-11 place-items-center rounded-md hover:bg-alto aria-pressed:text-ambar">
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
            <path d="M1.500 10S5 4.500 10 4.500 18.500 10 18.500 10 15 15.500 10 15.500 1.500 10 1.500 10z" /><circle cx="10" cy="10" r="2.500" />{p.oculta && <path d="M3 17L17 3" />}
          </svg>
        </button>
      )}
      {!esEscrito(p.tipo) && (
        <button type="button" aria-pressed={p.muda} aria-label={`Silenciar la pista ${nombre}`} title="Silenciar" onClick={() => cambiar({ muda: !p.muda })} className="grid size-11 place-items-center rounded-md hover:bg-alto aria-pressed:text-ambar">
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
            <path d="M2 7.500h3.500L10 4v12l-4.500-3.500H2z" /><path d={p.muda ? "M13 7.500l5 5M18 7.500l-5 5" : "M13 7a4.200 4.200 0 010 6M15.500 4.800a7.500 7.500 0 010 10.400"} />
          </svg>
        </button>
      )}
    </div>
  );
}

/** Fotogramas y forma de onda, solo de la parte que se ve. */
const Adorno = memo(function Adorno({ clip: c, medio, px, f, alto, desde, hasta, imagen }: { clip: ClipE; medio?: Medio; px: number; f: number; alto: number; desde: number; hasta: number; imagen: boolean }) {
  const lista = medio?.ligera?.estado === "lista";
  const tira = useAdorno(lista && imagen ? `/medios/${medio.id}/tira` : null, "imagen");
  const onda = useAdorno(lista && medio.con_sonido && !c.mudo ? `/medios/${medio.id}/onda` : null, "onda");
  const lienzo = useRef<HTMLCanvasElement>(null);
  const a = Math.max(0, Math.floor(desde));
  const b = Math.min(Math.ceil(c.dura * px), Math.ceil(hasta));
  const ancho = Math.max(0, b - a);
  useEffect(() => {
    const l = lienzo.current;
    const g = l?.getContext("2d");
    if (!l || !g || !ancho || !medio) return;
    l.width = ancho;
    l.height = alto;
    const segundo = (x: number) => c.desde + ((x / px) * c.velocidad) / f;
    if (tira instanceof HTMLImageElement) {
      const w = tira.naturalWidth / 40;
      const paso = (alto * w) / tira.naturalHeight;
      for (let x = Math.floor(a / paso) * paso; x < b; x += paso) {
        const k = Math.min(39, Math.max(0, Math.floor((segundo(x + paso / 2) / medio.duracion) * 40)));
        g.drawImage(tira, k * w, 0, w, tira.naturalHeight, x - a, 0, paso, alto);
      }
    }
    if (onda instanceof Uint8Array) {
      g.fillStyle = imagen ? "rgba(233,236,239,.75)" : "#8fd6a8";
      const [abajo, h] = imagen ? [alto, alto * 0.4] : [alto, alto - 18];
      for (let x = 0; x < ancho; x += 2) {
        const [i, j] = [Math.floor(segundo(a + x) * 50), Math.max(1, Math.ceil(segundo(a + x + 2) * 50))];
        let m = 0;
        for (let k = i; k < Math.max(i + 1, j) && k < onda.length; k++) m = Math.max(m, onda[k]!);
        const y = (Math.min(255, m * c.volumen) / 255) * h;
        g.fillRect(x, abajo - y, 1.5, y);
      }
    }
  }, [tira, onda, a, b, ancho, alto, px, f, c.desde, c.velocidad, c.volumen, medio, imagen]);
  return (
    <>
      <canvas ref={lienzo} aria-hidden className="absolute top-0 h-full" style={{ left: a, width: ancho }} />
      {medio?.disponible && medio.ligera?.estado === "preparando" && <span aria-hidden className="absolute bottom-0 left-0 bg-hueco/85 px-1.5 text-xs">Preparando {Math.floor((medio.ligera.parte ?? 0) * 100)} %</span>}
    </>
  );
});

const adornos = new Map<string, Promise<HTMLImageElement | Uint8Array>>();
function useAdorno(ruta: string | null, tipo: "imagen" | "onda") {
  const { cliente } = useServicio();
  const [r, poner] = useState<HTMLImageElement | Uint8Array | null>(null);
  useEffect(() => {
    let vivo = true;
    poner(null);
    if (!ruta) return;
    let p = adornos.get(ruta);
    if (!p) {
      p = cliente.archivo(ruta).then(async (b) => {
        if (tipo === "onda") return new Uint8Array(await b.arrayBuffer());
        const i = new Image();
        i.src = URL.createObjectURL(b);
        await i.decode();
        return i;
      });
      adornos.set(ruta, p);
      p.catch(() => adornos.delete(ruta));
    }
    p.then((x) => vivo && poner(x), () => {});
    return () => {
      vivo = false;
    };
  }, [cliente, ruta, tipo]);
  return r;
}
