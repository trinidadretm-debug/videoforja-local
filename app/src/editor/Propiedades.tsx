import { useEffect, useId, useState, type ReactNode } from "react";
import { esEscrito, esSonido, fin, nombreClip, nombrePista, ritmo, tipoDe, TRANSICIONES, type ClipE, type Documento, type Medios, type Pista, type Texto } from "./modelo";
import * as O from "./operaciones";

export type Editar = (f: (d: Documento) => Documento, clave?: string) => void;
export const coma = (n: number, d = 2) => String(Number(n.toFixed(d))).replace(".", ",");
export const pct = (n: number) => `${Math.round(n * 100)} %`;

export function Deslizador({ titulo, valor, min, max, paso, ver, cambiar, normal }: { titulo: string; valor: number; min: number; max: number; paso: number; ver: (n: number) => string; cambiar: (n: number) => void; normal?: number }) {
  const id = useId();
  return (
    <div className="grid grid-cols-[1fr_auto] items-center gap-x-2">
      <label htmlFor={id}>{titulo}</label>
      <span className="font-mono text-[13px]">
        {ver(valor)}
        {normal !== undefined && Math.abs(valor - normal) > 1e-6 && (
          <button type="button" className="boton-texto ml-1 px-1.5 font-sans" aria-label={`Restablecer ${titulo.toLowerCase()}`} onClick={() => cambiar(normal)}>Restablecer</button>
        )}
      </span>
      <input id={id} type="range" className="col-span-2 h-11 w-full" min={min} max={max} step={paso} value={valor} aria-valuetext={ver(valor)} onChange={(e) => cambiar(Number(e.target.value))} />
    </div>
  );
}

/** Se aplica al salir del campo o con Entrar; lo que no es un número se descarta. */
function Numero({ titulo, valor, cambiar }: { titulo: string; valor: number; cambiar: (n: number) => void }) {
  const [t, poner] = useState(coma(valor));
  useEffect(() => poner(coma(valor)), [valor]);
  const aplicar = () => {
    const n = Number(t.replace(",", "."));
    if (t.trim() && Number.isFinite(n) && n >= 0 && Math.abs(n - valor) > 0.004) cambiar(n);
    else poner(coma(valor));
  };
  return (
    <label className="flex min-w-0 flex-1 flex-col gap-1">
      {titulo}
      <input className="campo min-h-11 font-mono text-[13px]" inputMode="decimal" value={t} onChange={(e) => poner(e.target.value)} onBlur={aplicar} onKeyDown={(e) => e.key === "Enter" && aplicar()} />
    </label>
  );
}
export function Casilla({ titulo, valor, cambiar }: { titulo: string; valor: boolean; cambiar: (v: boolean) => void }) {
  return (
    <label className="flex min-h-11 items-center gap-2.5">
      <input type="checkbox" className="size-5 shrink-0 accent-ambar" checked={valor} onChange={(e) => cambiar(e.target.checked)} />
      {titulo}
    </label>
  );
}
export function Grupo({ titulo, abierto = false, children }: { titulo: string; abierto?: boolean; children: ReactNode }) {
  return (
    <details open={abierto} className="border-t border-carril">
      <summary className="flex min-h-11 items-center font-semibold before:mr-2 before:content-['+'] [[open]>&]:before:content-['−']">{titulo}</summary>
      <div className="flex flex-col gap-2 pb-4">{children}</div>
    </details>
  );
}

/** Letra, colores y estilo de un título o de todos los subtítulos. */
export function ControlesTexto({ texto: t, cambiar }: { texto: Texto; cambiar: (x: Partial<Texto>) => void }) {
  return (
    <>
      <label className="flex flex-col gap-1">
        Letra
        <select className="campo min-h-11" value={t.fuente} onChange={(e) => cambiar({ fuente: e.target.value as Texto["fuente"] })}>
          {["Archivo", "JetBrains Mono", "Arial", "Georgia", "Impact"].map((x) => <option key={x}>{x}</option>)}
        </select>
      </label>
      <Deslizador titulo="Tamaño" valor={t.tamano} min={0.02} max={0.4} paso={0.005} ver={(n) => `${coma(n * 100, 1)} %`} cambiar={(tamano) => cambiar({ tamano })} />
      <div className="flex gap-3">
        <label className="flex flex-1 flex-col gap-1">Color<input type="color" className="h-11 w-full rounded-lg bg-transparent" value={t.color} onChange={(e) => cambiar({ color: e.target.value })} /></label>
        {t.fondo && <label className="flex flex-1 flex-col gap-1">Color del fondo<input type="color" className="h-11 w-full rounded-lg bg-transparent" value={t.fondo} onChange={(e) => cambiar({ fondo: e.target.value })} /></label>}
      </div>
      <div className="grid grid-cols-2 gap-x-3">
        <Casilla titulo="Negrita" valor={t.negrita} cambiar={(negrita) => cambiar({ negrita })} />
        <Casilla titulo="Cursiva" valor={t.cursiva} cambiar={(cursiva) => cambiar({ cursiva })} />
        <Casilla titulo="Contorno" valor={t.contorno} cambiar={(contorno) => cambiar({ contorno })} />
        <Casilla titulo="Fondo" valor={!!t.fondo} cambiar={(x) => cambiar({ fondo: x ? "#15181c" : null })} />
      </div>
      <label className="flex flex-col gap-1">
        Alineación
        <select className="campo min-h-11" value={t.alinear} onChange={(e) => cambiar({ alinear: e.target.value as Texto["alinear"] })}>
          <option value="left">Izquierda</option><option value="center">Centro</option><option value="right">Derecha</option>
        </select>
      </label>
    </>
  );
}

export function PropiedadesClip({ doc, clip: c, medios, editar, elegir, verSubtitulos }: { doc: Documento; clip: ClipE; medios: Medios; editar: Editar; elegir: (id: number) => void; verSubtitulos: () => void }) {
  const f = ritmo(doc.fps);
  const tipo = tipoDe(doc, c);
  const m = c.medio ? medios[c.medio] : undefined;
  const poner = (x: Partial<ClipE>) => editar((d) => O.cambiar(d, c.id, x), `${c.id}:${Object.keys(x)}`);
  const visual = !esSonido(tipo);
  const esSub = tipo === "subtitulos";
  const suena = !esEscrito(tipo) && !!m?.con_sonido;
  const texto = (x: Partial<Texto>) => poner({ texto: { ...c.texto!, ...x } });
  const cruce = O.cruceDe(doc, c);
  return (
    <div className="flex flex-col gap-3">
      <h2 className="line-clamp-2 font-semibold break-words">{nombreClip(c, medios)}</h2>
      {c.texto && (
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1">
            Texto
            <textarea className="campo min-h-20" maxLength={500} value={c.texto.contenido} onChange={(e) => texto({ contenido: e.target.value })} />
          </label>
          {!esSub && <ControlesTexto texto={c.texto} cambiar={texto} />}
        </div>
      )}
      <Grupo titulo="Tiempo" abierto>
        <div className="flex gap-3">
          <Numero titulo="Empieza (s)" valor={c.inicio / f} cambiar={(n) => editar((d) => O.mover(d, c.id, Math.round(n * f)))} />
          <Numero titulo="Dura (s)" valor={c.dura / f} cambiar={(n) => editar((d) => O.recortarFin(d, c.id, c.inicio + Math.max(1, Math.round(n * f)), medios))} />
        </div>
        {c.medio && <Deslizador titulo="Velocidad" valor={c.velocidad} min={0.25} max={4} paso={0.05} normal={1} ver={(n) => `${coma(n)}x`} cambiar={(v) => editar((d) => O.cambiarVelocidad(d, c.id, v, medios), `${c.id}:velocidad`)} />}
        <Deslizador titulo="Fundido de entrada" valor={c.entra / f} min={0} max={Math.min(5, c.dura / f)} paso={0.1} ver={(n) => `${coma(n, 1)} s`} cambiar={(n) => poner({ entra: Math.round(n * f) })} />
        <Deslizador titulo="Fundido de salida" valor={c.sale / f} min={0} max={Math.min(5, c.dura / f)} paso={0.1} ver={(n) => `${coma(n, 1)} s`} cambiar={(n) => poner({ sale: Math.round(n * f) })} />
        {visual && !esSub && O.puedeTransicion(doc, c) && (
          <>
            <label className="flex flex-col gap-1">
              Transición con el clip anterior
              <select className="campo min-h-11" value={c.transicion} onChange={(e) => editar((d) => O.ponerTransicion(d, c.id, e.target.value as ClipE["transicion"], cruce ? cruce / f : 0.5))}>
                {TRANSICIONES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
              </select>
            </label>
            {c.transicion !== "corte" && <Deslizador titulo="Duración de la transición" valor={cruce / f} min={0.1} max={3} paso={0.1} ver={(n) => `${coma(n, 1)} s`} cambiar={(n) => editar((d) => O.ponerTransicion(d, c.id, c.transicion, n), `${c.id}:cruce`)} />}
          </>
        )}
      </Grupo>
      {suena && (
        <Grupo titulo="Sonido" abierto>
          <Deslizador titulo="Volumen" valor={c.volumen} min={0} max={2} paso={0.01} normal={1} ver={pct} cambiar={(volumen) => poner({ volumen })} />
          <Casilla titulo="Silenciar" valor={c.mudo} cambiar={(mudo) => poner({ mudo })} />
          {tipo === "video" && !c.mudo && (
            <button type="button" className="boton" onClick={() => {
              const [d, id] = O.separarSonido(doc, c.id, medios);
              editar(() => d);
              elegir(id);
            }}>
              Separar el sonido
            </button>
          )}
        </Grupo>
      )}
      {esSub && <button type="button" className="boton" onClick={verSubtitulos}>Ver todos los subtítulos y su aspecto</button>}
      {visual && !esSub && (
        <Grupo titulo="Posición y tamaño" abierto={!!c.texto}>
          {!c.texto && <Deslizador titulo="Escala" valor={c.escala} min={0.1} max={4} paso={0.01} normal={1} ver={pct} cambiar={(escala) => poner({ escala })} />}
          <Deslizador titulo="Horizontal" valor={c.x} min={-1} max={1} paso={0.005} normal={0} ver={pct} cambiar={(x) => poner({ x })} />
          <Deslizador titulo="Vertical" valor={c.y} min={-1} max={1} paso={0.005} normal={0} ver={pct} cambiar={(y) => poner({ y })} />
          <Deslizador titulo="Giro" valor={c.giro} min={-180} max={180} paso={1} normal={0} ver={(n) => `${n}°`} cambiar={(giro) => poner({ giro })} />
          <button type="button" className="boton" onClick={() => editar((d) => O.cambiar(d, c.id, { giro: c.giro >= 90 ? c.giro - 270 : c.giro + 90 }))}>Girar 90°</button>
          <Deslizador titulo="Opacidad" valor={c.opacidad} min={0} max={1} paso={0.01} normal={1} ver={pct} cambiar={(opacidad) => poner({ opacidad })} />
        </Grupo>
      )}
      {tipo === "video" && (
        <>
          <Grupo titulo="Recorte">
            {["Izquierda", "Arriba", "Derecha", "Abajo"].map((t, i) => (
              <Deslizador key={t} titulo={t} valor={c.recorte[i]!} min={0} max={Math.min(0.9, 0.95 - c.recorte[(i + 2) % 4]!)} paso={0.005} normal={0} ver={pct}
                cambiar={(n) => poner({ recorte: c.recorte.map((x, k) => (k === i ? n : x)) as ClipE["recorte"] })} />
            ))}
          </Grupo>
          <Grupo titulo="Color">
            <Deslizador titulo="Brillo" valor={c.brillo} min={0} max={2} paso={0.01} normal={1} ver={pct} cambiar={(brillo) => poner({ brillo })} />
            <Deslizador titulo="Contraste" valor={c.contraste} min={0} max={2} paso={0.01} normal={1} ver={pct} cambiar={(contraste) => poner({ contraste })} />
            <Deslizador titulo="Saturación" valor={c.saturacion} min={0} max={2} paso={0.01} normal={1} ver={pct} cambiar={(saturacion) => poner({ saturacion })} />
          </Grupo>
        </>
      )}
      <p className="text-sm text-suave">Termina en {coma(fin(c) / f)} s. Los archivos originales no cambian.</p>
    </div>
  );
}

/** Volumen, silencio y papel de la pista en la mezcla. */
export function MezclaPista({ pista: p, editar }: { pista: Pista; editar: Editar }) {
  const poner = (c: Partial<Pista>) => editar((d) => O.cambiarPista(d, p.id, c), `p${p.id}:${Object.keys(c)}`);
  return (
    <>
      <Deslizador titulo="Volumen de la pista" valor={p.volumen} min={0} max={2} paso={0.01} normal={1} ver={pct} cambiar={(volumen) => poner({ volumen })} />
      <Casilla titulo="Silenciar la pista" valor={p.muda} cambiar={(muda) => poner({ muda })} />
      {p.tipo === "musica"
        ? <Deslizador titulo="Volumen cuando hay voz" valor={p.baja} min={0} max={1} paso={0.01} normal={0.3} ver={(n) => (n === 1 ? "No baja" : pct(n))} cambiar={(baja) => poner({ baja })} />
        : <Casilla titulo="Aquí se habla: la música baja" valor={p.voz} cambiar={(voz) => poner({ voz })} />}
    </>
  );
}

export function PropiedadesPista({ doc, pista: p, editar }: { doc: Documento; pista: Pista; editar: Editar }) {
  return (
    <div className="flex flex-col gap-3">
      <h2 className="font-semibold">Pista {nombrePista(doc, p)}</h2>
      {!esEscrito(p.tipo) && <MezclaPista pista={p} editar={editar} />}
      {p.tipo !== "subtitulos" && <button type="button" className="boton" onClick={() => editar((d) => O.agregarPista(d, p.tipo, p.voz)[0])}>Añadir otra pista igual</button>}
      {O.puedeQuitarse(doc, p) && <button type="button" className="boton" onClick={() => editar((d) => O.quitarPista(d, p.id))}>Quitar esta pista y sus clips</button>}
      {doc.pistas.filter((x) => x.tipo === p.tipo).length > 1 && !esSonido(p.tipo) && <p className="text-sm text-suave">Lo que está en una pista de arriba tapa lo de abajo.</p>}
    </div>
  );
}

const FORMAS: [string, number, number][] = [["Horizontal 1080p", 1920, 1080], ["Horizontal 720p", 1280, 720], ["Vertical 1080p", 1080, 1920], ["Vertical 720p", 720, 1280], ["Cuadrado", 1080, 1080]];
export function PropiedadesProyecto({ doc, editar }: { doc: Documento; editar: Editar }) {
  const actual = `${doc.ancho}x${doc.alto}`;
  const fps = ["24000/1001", "24", "25", "30000/1001", "30", "50", "60"];
  return (
    <div className="flex flex-col gap-3">
      <h2 className="font-semibold">Imagen del proyecto</h2>
      <label className="flex flex-col gap-1">
        Tamaño
        <select className="campo min-h-11" value={actual} onChange={(e) => {
          const [ancho, alto] = e.target.value.split("x").map(Number) as [number, number];
          editar((d) => O.cambiarFormato(d, { ancho, alto }));
        }}>
          {!FORMAS.some(([, w, h]) => `${w}x${h}` === actual) && <option value={actual}>{doc.ancho} x {doc.alto}</option>}
          {FORMAS.map(([t, w, h]) => <option key={t} value={`${w}x${h}`}>{t} ({w} x {h})</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        Fotogramas por segundo
        <select className="campo min-h-11" value={doc.fps} onChange={(e) => editar((d) => O.cambiarFormato(d, { fps: e.target.value }))}>
          {[...new Set([doc.fps, ...fps])].map((x) => <option key={x} value={x}>{coma(ritmo(x), 3)}</option>)}
        </select>
      </label>
      <p className="text-sm text-suave">Elige un clip o una pista en la línea de tiempo para ver sus ajustes.</p>
    </div>
  );
}
