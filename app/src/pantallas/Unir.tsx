import { useCallback, useEffect, useRef, useState } from "react";
import { Aviso, CajaFallo, Opciones } from "../componentes/basicos";
import { Exportaciones } from "../componentes/Exportaciones";
import { Reproductor } from "../componentes/Reproductor";
import { proyectoDesde } from "../editor/entrada";
import { plural, reloj } from "../formato";
import { comoFallo } from "../servicio/cliente";
import { useAccion, useArchivo, useServicio } from "../servicio/estado";
import { alArrastrar, elegirDestino, elegirVideos } from "../servicio/plataforma";
import type { Fallo, Medio, PiezaUnion, Resolucion, Transicion, Union, VistaUnion } from "../servicio/tipos";

const TRANSICIONES: [Transicion, string][] = [["corte", "Corte directo"], ["cruzado", "Fundido cruzado"], ["negro", "Fundido a negro"], ["deslizar", "Deslizar"]];
const SEGUNDOS = [0.3, 0.5, 1, 2];
type Fila = PiezaUnion & { clave: number };
let siguienteClave = 1;

export function Unir({ abrirEnEditor }: { abrirEnEditor: (id: number) => void }) {
  const { cliente } = useServicio();
  const [filas, ponerFilas] = useState<Fila[]>([]);
  const [opciones, ponerOpciones] = useState<Omit<Union, "elementos">>({ formato: "h264", resolucion: "original", quitar_repetidos: false });
  const [vista, ponerVista] = useState<VistaUnion | null>(null);
  const [medios, ponerMedios] = useState<Record<number, Medio>>({});
  const [anterior, ponerAnterior] = useState<Fila[] | null>(null);
  const [fallos, ponerFallos] = useState<Fallo[]>([]);
  const [sinGuardar, ponerSinGuardar] = useState<Fallo | null>(null);
  const [enVista, ponerEnVista] = useState<{ url: string; titulo: string; duracion: number } | null>(null);
  const [mensaje, ponerMensaje] = useState("");
  const [encima, ponerEncima] = useState(false);
  const anadir = useAccion();
  const exportar = useAccion();
  const actual = useRef<{ filas: Fila[]; opciones: Omit<Union, "elementos"> }>({ filas, opciones });
  actual.current = { filas, opciones };

  const union = useCallback((): Union => ({ ...actual.current.opciones, elementos: actual.current.filas.map(({ clave: _, ...e }) => e) }), []);
  const recibir = useCallback((v: VistaUnion) => {
    ponerVista(v);
    ponerMedios((m) => ({ ...m, ...Object.fromEntries(v.medios.map((x) => [x.id, x])) }));
  }, []);

  // Cada cambio se guarda en el momento; si llegan varios seguidos, cuenta el último.
  const guardando = useRef(false);
  const otraVez = useRef(false);
  const guardar = useCallback(async () => {
    if (guardando.current) {
      otraVez.current = true;
      return;
    }
    guardando.current = true;
    try {
      do {
        otraVez.current = false;
        recibir(await cliente.hacer<VistaUnion>("/union", union()));
      } while (otraVez.current);
      ponerSinGuardar(null);
    } catch (e) {
      ponerSinGuardar(comoFallo(e));
    } finally {
      guardando.current = false;
    }
  }, [cliente, recibir, union]);

  const cambiar = useCallback((nuevas: Fila[], ops = actual.current.opciones) => {
    actual.current = { filas: nuevas, opciones: ops };
    ponerFilas(nuevas);
    ponerOpciones(ops);
    void guardar();
  }, [guardar]);

  useEffect(() => {
    let vivo = true;
    cliente.leer<VistaUnion>("/union").then((v) => {
      if (!vivo) return;
      const { elementos, ...ops } = v.union;
      ponerFilas(elementos.map((e) => ({ ...e, clave: siguienteClave++ })));
      ponerOpciones(ops);
      recibir(v);
    }, (e) => vivo && ponerSinGuardar(comoFallo(e)));
    return () => {
      vivo = false;
    };
  }, [cliente, recibir]);

  const { hacer: hacerAnadir } = anadir;
  const sumar = useCallback(
    (rutas: string[]) =>
      void hacerAnadir(async () => {
        const r = await cliente.hacer<{ medios: Medio[]; fallos: Fallo[] }>("/medios", { rutas });
        ponerMedios((m) => ({ ...m, ...Object.fromEntries(r.medios.map((x) => [x.id, x])) }));
        if (r.medios.length) cambiar([...actual.current.filas, ...r.medios.map((x) => ({ medio: x.id, transicion: "corte" as const, segundos: 0.5, clave: siguienteClave++ }))]);
        ponerFallos(r.fallos);
        ponerMensaje(r.medios.length ? `${plural(r.medios.length, "video añadido", "videos añadidos")}.` : "");
      }),
    [cliente, cambiar, hacerAnadir],
  );
  useEffect(() => alArrastrar(ponerEncima, (rutas) => rutas.length && sumar(rutas)), [sumar]);

  function mover(de: number, a: number) {
    if (a < 0 || a >= filas.length || a === de) return;
    const n = [...filas];
    n.splice(a, 0, ...n.splice(de, 1));
    cambiar(n);
    ponerMensaje(`${medios[filas[de]!.medio]?.nombre ?? "Video"}: ahora en la posición ${a + 1} de ${filas.length}.`);
  }
  const editar = (i: number, c: Partial<PiezaUnion>) => cambiar(filas.map((f, k) => (k === i ? { ...f, ...c } : f)));
  function quitar(nuevas: Fila[]) {
    ponerAnterior(filas);
    cambiar(nuevas);
  }
  const lanzar = (como: boolean) =>
    void exportar.hacer(async () => {
      let destino: string | null = null;
      if (como && !(destino = await elegirDestino(opciones.formato === "webm" ? "webm" : "mp4"))) return;
      // El cuadro de Windows ya preguntó si se reemplaza un archivo existente.
      await cliente.hacer("/exportaciones", { union: union(), destino, reemplazar: como });
      ponerMensaje("Exportación añadida.");
    });

  const plan = vista?.plan;
  const primero = filas[0] && medios[filas[0].medio];
  return (
    <div className="flex flex-col gap-6">
      {encima && (
        <div aria-hidden className="pointer-events-none fixed inset-3 z-20 grid place-items-center rounded-2xl border-2 border-dashed border-ambar bg-fondo/85 text-xl font-bold">
          Suelta los videos para añadirlos
        </div>
      )}
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-[28px] leading-tight font-bold">Unir videos</h1>
        {filas.length > 0 && <button type="button" className="boton" onClick={() => quitar([])}>Vaciar la lista</button>}
        <button type="button" className="boton" disabled={anadir.ocupado} onClick={() => void elegirVideos().then((r) => r?.length && sumar(r))}>
          {anadir.ocupado ? "Leyendo los videos…" : "Añadir videos"}
        </button>
      </header>
      {anadir.fallo && <CajaFallo fallo={anadir.fallo} />}
      {sinGuardar && <CajaFallo fallo={sinGuardar} />}
      {fallos.map((f, i) => <CajaFallo key={i} fallo={f} />)}
      <p role="status" className="sr-only">{mensaje}</p>
      {anterior && (
        <Aviso>
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-auto">Se quitó de la lista. El archivo sigue en su carpeta.</span>
            <button type="button" className="boton-texto" onClick={() => { cambiar(anterior); ponerAnterior(null); }}>Deshacer</button>
            <button type="button" className="boton-texto" onClick={() => ponerAnterior(null)}>Cerrar</button>
          </div>
        </Aviso>
      )}
      <div className="grid items-start gap-8 xl:grid-cols-[minmax(440px,3fr)_minmax(380px,2fr)]">
        <section aria-label="Videos en orden" className="min-w-0">
          {filas.length === 0 ? (
            <button type="button" className="grid min-h-56 w-full place-items-center rounded-xl border-[1.5px] border-dashed border-borde bg-panel p-6 text-center hover:bg-alto" onClick={() => void elegirVideos().then((r) => r?.length && sumar(r))}>
              <span>
                Arrastra aquí tus videos o elígelos
                <span className="mt-1 block text-sm text-suave">MP4, MOV, MKV, WebM o AVI. Los originales nunca se modifican.</span>
              </span>
            </button>
          ) : (
            <>
              {filas.length > 1 && (
                <label className="mb-3 flex flex-wrap items-center gap-3 text-sm">
                  Transición entre todos
                  <select
                    className="campo min-h-11 w-auto" value={filas.slice(0, -1).every((f) => f.transicion === filas[0]!.transicion) ? filas[0]!.transicion : ""}
                    onChange={(e) => cambiar(filas.map((f) => ({ ...f, transicion: e.target.value as Transicion })))}
                  >
                    <option value="" disabled>Varias</option>
                    {TRANSICIONES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                  </select>
                </label>
              )}
              <ListaOrdenable
                filas={filas} medios={medios} mover={mover} quitar={(i) => quitar(filas.filter((_, k) => k !== i))} editar={editar}
                ver={(m) => ponerEnVista({ url: cliente.direccion(m.url!), titulo: m.nombre, duracion: m.duracion })} cruces={plan?.cruces ?? []}
              />
            </>
          )}
        </section>

        <section aria-label="Vista previa y exportación" className="flex min-w-0 flex-col gap-6">
          {enVista && <Reproductor key={enVista.url} {...enVista} />}
          <div className="flex flex-col gap-4 rounded-xl bg-panel p-5">
            <h2 className="text-[19px] font-bold">Exportar</h2>
            <label className="flex flex-col gap-2 font-semibold">
              Formato
              <select className="campo min-h-11" value={opciones.formato} onChange={(e) => cambiar(filas, { ...opciones, formato: e.target.value as Union["formato"] })}>
                <option value="h264">MP4, H.264 (el más compatible)</option>
                <option value="h265">MP4, H.265 (ocupa menos)</option>
                <option value="webm">WebM, VP9 (más lento)</option>
              </select>
            </label>
            <Opciones<Resolucion>
              titulo="Resolución" valor={opciones.resolucion} elegir={(resolucion) => cambiar(filas, { ...opciones, resolucion })}
              opciones={[{ valor: "original", texto: "Original" }, { valor: "480", texto: "480p" }, { valor: "720", texto: "720p" }, { valor: "1080", texto: "1080p" }]}
              ayuda={primero && "La forma y la resolución original son las del primer video. Los demás se ajustan con bandas negras si hace falta."}
            />
            {!!plan?.encadenados && (
              <label className="flex min-h-11 items-center gap-2.5">
                <input type="checkbox" className="size-5 shrink-0 accent-ambar" checked={opciones.quitar_repetidos} onChange={(e) => cambiar(filas, { ...opciones, quitar_repetidos: e.target.checked })} />
                <span>
                  Suavizar el paso entre clips generados
                  <span className="block text-sm text-suave">Quita el fotograma que se repite en cada unión. Obliga a recodificar.</span>
                </span>
              </label>
            )}
            {plan && (
              <div className="rounded-[10px] bg-alto px-4 py-3">
                <p className="font-mono">{reloj(plan.duracion)}, {plan.ancho} x {plan.alto}, {String(plan.fps).replace(".", ",")} fps</p>
                <p className="text-sm text-suave">
                  {plan.sin_recodificar ? "La imagen se copia sin recodificar: es rápido y no pierde calidad." : `Se recodifica. ${plan.motivos.join(" ")}`}
                </p>
              </div>
            )}
            {vista?.fallo && filas.length > 0 && <CajaFallo fallo={vista.fallo} />}
            {exportar.fallo && <CajaFallo fallo={exportar.fallo} />}
            <div className="flex flex-wrap gap-3">
              <button type="button" className="boton-principal min-h-13 flex-1 text-[17px]" disabled={!plan || exportar.ocupado} onClick={() => lanzar(false)}>Unir y exportar</button>
              <button type="button" className="boton min-h-13" disabled={!plan || exportar.ocupado} onClick={() => lanzar(true)}>Guardar como…</button>
            </div>
            <button
              type="button" className="boton" disabled={!plan || exportar.ocupado}
              onClick={() => void exportar.hacer(async () => abrirEnEditor(await proyectoDesde(cliente, primero!.nombre.replace(/\.\w+$/, ""), union().elementos, Object.values(medios))))}
            >
              Abrir en el editor
            </button>
            <p className="text-sm text-suave">Unir y exportar guarda en la carpeta datos\exportados.</p>
          </div>
          <Exportaciones ver={(e) => ponerEnVista({ url: cliente.direccion(e.url!), titulo: e.nombre, duracion: e.resultado!.duracion })} />
        </section>
      </div>
    </div>
  );
}

function ListaOrdenable({ filas, medios, mover, quitar, editar, ver, cruces }: {
  filas: Fila[]; medios: Record<number, Medio>; mover: (de: number, a: number) => void; quitar: (i: number) => void;
  editar: (i: number, c: Partial<PiezaUnion>) => void; ver: (m: Medio) => void; cruces: number[];
}) {
  const lista = useRef<HTMLOListElement>(null);
  const [arrastre, ponerArrastre] = useState<{ de: number; a: number } | null>(null);
  // Con eventos de puntero: Windows reserva el arrastre nativo para los archivos que llegan de fuera.
  const destino = (y: number) => {
    const cajas = [...lista.current!.querySelectorAll<HTMLElement>("[data-fila]")].map((x) => x.getBoundingClientRect());
    const n = cajas.filter((c) => y > c.top + c.height / 2).length;
    return Math.min(filas.length - 1, arrastre && n > arrastre.de ? n - 1 : n);
  };
  return (
    <ol ref={lista} className="flex flex-col">
      {filas.map((f, i) => {
        const m = medios[f.medio];
        const nombre = m?.nombre ?? "Video";
        const marca = arrastre && arrastre.a === i && arrastre.a !== arrastre.de;
        return (
          <li key={f.clave}>
            <div
              data-fila
              className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border-2 bg-panel p-3 ${arrastre?.de === i ? "opacity-50" : ""} ${marca ? "border-ambar" : "border-transparent"}`}
            >
              <span
                aria-hidden title="Arrastra para cambiar el orden" className="grid h-11 w-7 cursor-grab touch-none place-items-center text-suave select-none"
                onPointerDown={(e) => {
                  if (e.button) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  ponerArrastre({ de: i, a: i });
                }}
                onPointerMove={(e) => arrastre && ponerArrastre({ de: arrastre.de, a: destino(e.clientY) })}
                onPointerUp={() => {
                  if (arrastre) mover(arrastre.de, arrastre.a);
                  ponerArrastre(null);
                }}
                onPointerCancel={() => ponerArrastre(null)}
              >
                <svg width="12" height="20" viewBox="0 0 12 20" fill="currentColor"><path d="M1 2h3v3H1zM8 2h3v3H8zM1 8.500h3v3H1zM8 8.500h3v3H8zM1 15h3v3H1zM8 15h3v3H8z" /></svg>
              </span>
              <span className="w-5 text-right font-mono text-[13px] text-suave">{i + 1}</span>
              <MiniaturaMedio medio={m} />
              <div className="min-w-40 flex-1">
                <p className="line-clamp-2 font-semibold break-words" title={nombre}>{nombre}</p>
                {m && (
                  <p className="text-sm text-suave">
                    <span className="font-mono text-[13px]">{reloj(m.duracion)}</span>, {m.ancho} x {m.alto}{m.con_sonido ? "" : ", sin sonido"}
                  </p>
                )}
                {m && !m.disponible && <p role="alert" className="text-sm text-mal">El archivo cambió o ya no está. Quítalo y vuelve a añadirlo.</p>}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button type="button" className="boton w-11 px-0" aria-label={`Subir ${nombre}`} disabled={i === 0} onClick={() => mover(i, i - 1)}>↑</button>
                <button type="button" className="boton w-11 px-0" aria-label={`Bajar ${nombre}`} disabled={i === filas.length - 1} onClick={() => mover(i, i + 1)}>↓</button>
                {m?.url && <button type="button" className="boton-texto" aria-label={`Ver ${nombre}`} onClick={() => ver(m)}>Ver</button>}
                <button type="button" className="boton-texto" aria-label={`Quitar ${nombre}`} onClick={() => quitar(i)}>Quitar</button>
              </div>
            </div>
            {i < filas.length - 1 && (
              <div className="flex flex-wrap items-center gap-2 py-2 pl-12 text-sm">
                <select className="campo min-h-11 w-auto" aria-label={`Transición entre el ${i + 1} y el ${i + 2}`} value={f.transicion} onChange={(e) => editar(i, { transicion: e.target.value as Transicion })}>
                  {TRANSICIONES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                </select>
                {f.transicion !== "corte" && (
                  <>
                    <select className="campo min-h-11 w-auto" aria-label={`Duración de la transición ${i + 1}`} value={f.segundos} onChange={(e) => editar(i, { segundos: Number(e.target.value) })}>
                      {SEGUNDOS.map((s) => <option key={s} value={s}>{String(s).replace(".", ",")} s</option>)}
                    </select>
                    {cruces[i] != null && cruces[i]! < f.segundos - 0.06 && <span className="text-suave">Se acorta: el video es muy breve.</span>}
                  </>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function MiniaturaMedio({ medio }: { medio?: Medio }) {
  const { url } = useArchivo(medio?.disponible ? `/medios/${medio.id}/miniatura` : null);
  return <span className="block h-[54px] w-24 shrink-0 overflow-hidden rounded-md bg-hueco">{url && <img src={url} alt="" className="h-full w-full object-contain" />}</span>;
}
