import { memo, useEffect, useRef, useState } from "react";
import { Barra, CajaFallo } from "../componentes/basicos";
import { plural, tiempo } from "../formato";
import { useAccion, useServicio } from "../servicio/estado";
import { elegirDestinoSrt, elegirSrt } from "../servicio/plataforma";
import type { Medio, Subtitulo, Transcripcion } from "../servicio/tipos";
import { instante } from "./Linea";
import { sonoras } from "./mezcla";
import { fin, nombrePista, ritmo, type ClipE, type Documento } from "./modelo";
import * as O from "./operaciones";
import { coma, ControlesTexto, Deslizador, Grupo, MezclaPista, pct, type Editar } from "./Propiedades";

const IDIOMAS: [string, string][] = [["auto", "Detectar"], ["es", "Español"], ["en", "Inglés"], ["fr", "Francés"], ["pt", "Portugués"], ["it", "Italiano"], ["de", "Alemán"]];
const PAGINA = 50;

function SinInstalar({ irAModelos }: { irAModelos: () => void }) {
  const { voz } = useServicio();
  if (!voz?.faltas.length) return null;
  return (
    <CajaFallo fallo={voz.faltas[0]!}>
      <button type="button" className="boton" onClick={irAModelos}>Ir a Modelos</button>
    </CajaFallo>
  );
}

export function PanelSubtitulos({ doc, nombre, elegido, editar, irAModelos, cursor, avisar, ver, empezar }: {
  doc: Documento; nombre: string; elegido: number | null; editar: Editar; irAModelos: () => void; cursor: () => number;
  avisar: (t: string) => void; ver: (c: ClipE) => void; empezar: (vuelta: number) => void;
}) {
  const { cliente, estado, voz } = useServicio();
  const [fuente, ponerFuente] = useState("todo");
  const [idioma, ponerIdioma] = useState("auto");
  const [nota, ponerNota] = useState("");
  const { ocupado, fallo, hacer } = useAccion();
  const tr = estado.transcripcion;
  const enMarcha = tr?.estado === "en_marcha";
  const lista = O.subtitulos(doc);
  const pistas = sonoras(doc);
  const elegidas = pistas.filter((p) => (fuente === "todo" ? p.tipo !== "musica" : p.id === Number(fuente))).map((p) => p.id);
  const aspecto = O.aspectoSubtitulos(doc);

  const crear = () =>
    void hacer(async () => {
      ponerNota("");
      const r = await cliente.hacer<Transcripcion>("/subtitulos", { doc, pistas: elegidas, idioma });
      empezar(r.vuelta);
    });
  const importar = () =>
    void hacer(async () => {
      const ruta = await elegirSrt();
      if (!ruta) return;
      const { subtitulos } = await cliente.hacer<{ subtitulos: Subtitulo[] }>("/subtitulos/leer", { ruta });
      const d = O.ponerSubtitulos(doc, subtitulos);
      const fuera = subtitulos.filter((s) => Math.round(s.desde * ritmo(d.fps)) >= Math.max(...O.subtitulos(d).map(fin), 0)).length;
      editar(() => d);
      ponerNota(`Importados ${plural(O.subtitulos(d).length, "subtítulo")}.${fuera ? ` ${plural(fuera, "queda", "quedan")} fuera porque ${fuera === 1 ? "empieza" : "empiezan"} después del final del montaje.` : ""}`);
    });
  const exportar = () =>
    void hacer(async () => {
      const ruta = await elegirDestinoSrt(nombre);
      if (!ruta) return;
      await cliente.hacer("/subtitulos/guardar", { ruta, subtitulos: O.comoLista(doc) });
      ponerNota("Archivo SRT guardado.");
    });
  return (
    <div className="flex flex-col gap-4">
      <SinInstalar irAModelos={irAModelos} />
      <div className="flex gap-3">
        <label className="flex min-w-0 flex-[3] flex-col gap-1">
          Escuchar
          <select className="campo min-h-11" value={pistas.some((p) => p.id === Number(fuente)) ? fuente : "todo"} onChange={(e) => ponerFuente(e.target.value)}>
            <option value="todo">Todo sin la música</option>
            {pistas.map((p) => <option key={p.id} value={p.id}>Pista {nombrePista(doc, p)}</option>)}
          </select>
        </label>
        <label className="flex min-w-0 flex-[2] flex-col gap-1">
          Idioma
          <select className="campo min-h-11" value={idioma} onChange={(e) => ponerIdioma(e.target.value)}>
            {IDIOMAS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
          </select>
        </label>
      </div>
      {enMarcha ? (
        <div className="flex flex-col gap-2">
          <p role="status">{tr.etapa}{tr.parte != null && <span className="font-mono text-[13px]"> {Math.floor(tr.parte * 100)} %</span>}</p>
          <Barra valor={tr.parte ?? 0} etiqueta="Creando subtítulos" />
          <p className="text-sm text-suave">Puedes seguir editando.</p>
          <button type="button" className="boton" onClick={() => void hacer(() => cliente.hacer("/subtitulos/cancelar"))}>Cancelar</button>
        </div>
      ) : (
        <>
          <button type="button" className="boton-principal" disabled={ocupado || !voz || voz.faltas.length > 0 || !doc.clips.some((c) => c.medio)} onClick={crear}>Crear subtítulos</button>
          <p className="text-sm text-suave">{lista.length ? "Sustituye los que hay; se puede deshacer. " : ""}Lo escribe un modelo en tu equipo: revisa nombres y palabras poco comunes.</p>
        </>
      )}
      {tr?.estado === "error" && tr.error && <CajaFallo fallo={tr.error} conRegistro />}
      {fallo && <CajaFallo fallo={fallo} />}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="boton flex-1" disabled={ocupado} onClick={importar}>Importar SRT</button>
        <button type="button" className="boton flex-1" disabled={ocupado || !O.comoLista(doc).length} onClick={exportar}>Exportar SRT</button>
      </div>
      {nota && <p role="status" className="text-bien">{nota}</p>}
      <button type="button" className="boton" onClick={() => {
        const [d, id] = O.agregarSubtitulo(doc, cursor());
        editar(() => d);
        ver(d.clips.find((c) => c.id === id)!);
        avisar("Subtítulo añadido.");
      }}>
        Añadir uno en el cursor
      </button>
      {lista.length > 0 && (
        <>
          <Grupo titulo="Aspecto de todos">
            <ControlesTexto texto={aspecto.texto} cambiar={(texto) => editar((d) => O.cambiarAspecto(d, { texto }), `sub:${Object.keys(texto)}`)} />
            <Deslizador titulo="Horizontal" valor={aspecto.x} min={-0.5} max={0.5} paso={0.005} normal={0} ver={pct} cambiar={(x) => editar((d) => O.cambiarAspecto(d, { x }), "sub:x")} />
            <Deslizador titulo="Vertical" valor={aspecto.y} min={-0.5} max={0.5} paso={0.005} normal={0.38} ver={pct} cambiar={(y) => editar((d) => O.cambiarAspecto(d, { y }), "sub:y")} />
          </Grupo>
          <Lista {...{ lista, elegido, editar, ver }} f={ritmo(doc.fps)} />
        </>
      )}
    </div>
  );
}

function Lista({ lista, elegido, editar, ver, f }: { lista: ClipE[]; elegido: number | null; editar: Editar; ver: (c: ClipE) => void; f: number }) {
  const [pagina, ponerPagina] = useState(0);
  const caja = useRef<HTMLOListElement>(null);
  const cual = lista.findIndex((c) => c.id === elegido);
  const paginas = Math.ceil(lista.length / PAGINA);
  const n = Math.min(pagina, paginas - 1);
  useEffect(() => {
    if (cual >= 0) ponerPagina(Math.floor(cual / PAGINA));
  }, [cual]);
  // Lleva a la vista el elegido, sin mover el resto de la pantalla.
  useEffect(() => {
    const fila = caja.current?.querySelector<HTMLElement>(`[data-subtitulo="${elegido}"]`);
    const panel = fila?.closest("section");
    if (!fila || !panel || panel.scrollHeight <= panel.clientHeight || fila.contains(document.activeElement)) return;
    panel.scrollTop += fila.getBoundingClientRect().top - panel.getBoundingClientRect().top - 60;
  }, [elegido, n]);
  // Las filas no se vuelven a dibujar si su subtítulo no cambió.
  const datos = useRef({ editar, ver });
  datos.current = { editar, ver };
  return (
    <>
      <h2 className="font-semibold">{plural(lista.length, "subtítulo")}</h2>
      {paginas > 1 && (
        <div className="flex items-center gap-2">
          <button type="button" className="boton px-3" disabled={!n} onClick={() => ponerPagina(n - 1)}>Anteriores</button>
          <span className="flex-1 text-center font-mono text-[13px]">{n * PAGINA + 1} a {Math.min(lista.length, (n + 1) * PAGINA)}</span>
          <button type="button" className="boton px-3" disabled={n >= paginas - 1} onClick={() => ponerPagina(n + 1)}>Siguientes</button>
        </div>
      )}
      <ol ref={caja} aria-label="Subtítulos">
        {lista.slice(n * PAGINA, (n + 1) * PAGINA).map((c, i) => (
          <Fila key={c.id} clip={c} numero={n * PAGINA + i + 1} f={f} elegido={c.id === elegido} ultimo={n * PAGINA + i === lista.length - 1} datos={datos} />
        ))}
      </ol>
    </>
  );
}

const Fila = memo(function Fila({ clip: c, numero, f, elegido, ultimo, datos }: { clip: ClipE; numero: number; f: number; elegido: boolean; ultimo: boolean; datos: { current: { editar: Editar; ver: (c: ClipE) => void } } }) {
  const editar: Editar = (g, clave) => datos.current.editar(g, clave);
  return (
    <li data-subtitulo={c.id} className={`flex flex-col gap-1 border-t py-2 ${elegido ? "border-ambar" : "border-carril"}`}>
      <div className="flex flex-wrap items-center gap-1">
        <button type="button" className={`mr-auto min-h-11 rounded-md px-1 font-mono text-[13px] underline underline-offset-3 hover:text-ambar ${elegido ? "text-ambar" : ""}`} aria-label={`${instante(c.inicio, f)} a ${instante(fin(c), f)}, ir al subtítulo ${numero}`} onClick={() => datos.current.ver(c)}>
          {instante(c.inicio, f)} a {instante(fin(c), f)}
        </button>
        {!ultimo && <button type="button" className="boton-texto" aria-label={`Juntar el subtítulo ${numero} con el siguiente`} onClick={() => editar((d) => O.juntarSiguiente(d, c.id))}>Juntar</button>}
        <button type="button" className="boton-texto" aria-label={`Borrar el subtítulo ${numero}`} onClick={() => editar((d) => O.borrar(d, c.id))}>Borrar</button>
      </div>
      <textarea
        className="campo field-sizing-content min-h-11" rows={2} maxLength={500} aria-label={`Texto del subtítulo ${numero}`} value={c.texto!.contenido}
        onChange={(e) => {
          const contenido = e.target.value;
          editar((d) => O.cambiar(d, c.id, { texto: { ...c.texto!, contenido } }), `${c.id}:texto`);
        }}
      />
    </li>
  );
});

export function PanelVoz({ irAModelos, usar, alEscuchar }: { irAModelos: () => void; usar: (m: Medio) => void; alEscuchar: () => void }) {
  const { cliente, voz } = useServicio();
  const [texto, ponerTexto] = useState("");
  const [cual, ponerCual] = useState("");
  const [velocidad, ponerVelocidad] = useState(1);
  const [hecha, ponerHecha] = useState<Medio | null>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const { ocupado, fallo, hacer } = useAccion();
  const elegida = voz?.voces.find((v) => v.id === cual) ?? voz?.voces[0];
  useEffect(() => ponerHecha(null), [texto, elegida?.id, velocidad, cliente]);
  const crear = async () => hecha ?? (await cliente.hacer<Medio>("/voz", { texto, voz: elegida!.id, velocidad }));
  const apagado = ocupado || !elegida || !!voz?.faltas.length || !texto.trim();
  return (
    <div className="flex flex-col gap-4">
      <SinInstalar irAModelos={irAModelos} />
      <label className="flex flex-col gap-1">
        Texto que se dirá
        <textarea className="campo min-h-32" maxLength={5000} value={texto} onChange={(e) => ponerTexto(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1">
        Voz
        <select className="campo min-h-11" value={elegida?.id ?? ""} onChange={(e) => ponerCual(e.target.value)}>
          {voz?.voces.map((v) => <option key={v.id} value={v.id}>{v.nombre}</option>)}
        </select>
      </label>
      {elegida?.citar && <p className="text-sm text-suave">Si publicas un video con esta voz, cita la fuente: {elegida.citar}.</p>}
      <Deslizador titulo="Velocidad al hablar" valor={velocidad} min={0.7} max={1.5} paso={0.05} normal={1} ver={(n) => `${coma(n)}x`} cambiar={ponerVelocidad} />
      {fallo && <CajaFallo fallo={fallo} conRegistro />}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="boton flex-1" disabled={apagado} onClick={() => void hacer(async () => {
          alEscuchar();
          const m = await crear();
          ponerHecha(m);
          const a = audio.current!;
          const url = cliente.direccion(m.url!);
          if (a.src !== url) a.src = url;
          a.currentTime = 0;
          void a.play().catch(() => {}); // si el sistema no deja sonar solo, quedan los controles
        })}>{ocupado ? "Creando la voz…" : "Escuchar"}</button>
        <button type="button" className="boton-principal flex-1" disabled={apagado} onClick={() => void hacer(async () => {
          audio.current?.pause();
          const m = await crear();
          ponerHecha(m);
          usar(m);
        })}>Añadir en el cursor</button>
      </div>
      <audio ref={audio} controls hidden={!hecha} aria-label="Voz creada" className="w-full" />
      {hecha && <p className="text-sm text-suave">Dura {tiempo(hecha.duracion)}.</p>}
      <p className="text-sm text-suave">La voz va a una pista propia y la música baja mientras habla. El video exportado indica en sus datos que contiene IA.</p>
    </div>
  );
}

export function PanelMezcla({ doc, editar }: { doc: Documento; editar: Editar }) {
  const pistas = sonoras(doc);
  const usadas = pistas.filter((p) => doc.clips.some((c) => c.pista === p.id));
  const hayMusica = usadas.some((p) => p.tipo === "musica");
  return (
    <div className="flex flex-col gap-4">
      {hayMusica && !usadas.some((p) => p.voz && p.tipo !== "musica") && <p className="text-suave">Para que la música baje al hablar, marca la pista donde está la voz.</p>}
      {pistas.map((p) => (
        <section key={p.id} aria-label={`Mezcla de ${nombrePista(doc, p)}`} className="flex flex-col gap-1 border-t border-carril pt-3">
          <h2 className="font-semibold">{nombrePista(doc, p)}{!usadas.includes(p) && <span className="font-normal text-suave">, vacía</span>}</h2>
          <MezclaPista pista={p} editar={editar} />
        </section>
      ))}
      <p className="text-sm text-suave">El volumen de un clip suelto y sus fundidos están en Ajustes, al elegirlo.</p>
    </div>
  );
}
