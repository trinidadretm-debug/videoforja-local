import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as Puntero, type RefObject } from "react";
import { Aviso, CajaFallo, Dialogo, Opciones } from "../componentes/basicos";
import { Miniatura } from "../componentes/Miniatura";
import { crearProyecto } from "../editor/entrada";
import { cargarLetras } from "../editor/dibujo";
import { useHistorial } from "../editor/historial";
import { instante, Linea, ZOOM } from "../editor/Linea";
import { enPista, fin, ritmo, tipoDe, total, vacio, type Documento, type Medios, type Proyecto } from "../editor/modelo";
import * as O from "../editor/operaciones";
import { PanelExportar } from "../editor/PanelExportar";
import { PanelMezcla, PanelSubtitulos, PanelVoz } from "../editor/PanelesVoz";
import { PropiedadesClip, PropiedadesPista, PropiedadesProyecto } from "../editor/Propiedades";
import { Reproductor } from "../editor/reproductor";
import { plural, tiempo } from "../formato";
import { comoFallo } from "../servicio/cliente";
import { useAccion, useServicio } from "../servicio/estado";
import { alArrastrar, elegirArchivos } from "../servicio/plataforma";
import type { Fallo, Medio, Subtitulo } from "../servicio/tipos";

const ULTIMO = "proyecto";
const fecha = (t: string) => new Date(t).toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** `pedido`: un proyecto que otra pantalla acaba de crear. */
export function Editor({ visible, pedido, irAModelos }: { visible: boolean; pedido: { id: number } | null; irAModelos: () => void }) {
  const { cliente } = useServicio();
  const [id, ponerId] = useState<number | null>(() => pedido?.id ?? (Number(localStorage.getItem(ULTIMO)) || null));
  const [proyecto, ponerProyecto] = useState<Proyecto | null>(null);
  const [fallo, ponerFallo] = useState<Fallo | null>(null);
  useEffect(() => {
    if (pedido) ponerId(pedido.id);
  }, [pedido]);
  const conCliente = useRef(cliente);
  conCliente.current = cliente;
  useEffect(() => {
    ponerProyecto(null);
    if (id == null) return localStorage.removeItem(ULTIMO);
    let vivo = true;
    conCliente.current.leer<Proyecto>(`/proyectos/${id}`).then(
      (p) => {
        if (!vivo) return;
        localStorage.setItem(ULTIMO, String(id));
        ponerFallo(null);
        ponerProyecto(p);
      },
      (e) => {
        if (!vivo) return;
        if (e.codigo !== 404) ponerFallo(comoFallo(e));
        ponerId(null);
      },
    );
    return () => {
      vivo = false;
    };
  }, [id]);
  if (id == null) return <ListaProyectos abrir={ponerId} fallo={fallo} />;
  if (!proyecto) return <p role="status" className="text-suave">Abriendo el proyecto…</p>;
  return <Mesa key={proyecto.id} proyecto={proyecto} visible={visible} salir={() => ponerId(null)} irAModelos={irAModelos} />;
}

interface Resumen {
  id: number;
  nombre: string;
  actualizado: string;
  clips: number;
  duracion: number;
}
function ListaProyectos({ abrir, fallo: previo }: { abrir: (id: number) => void; fallo: Fallo | null }) {
  const { cliente } = useServicio();
  const [lista, ponerLista] = useState<Resumen[] | null>(null);
  const [quitado, ponerQuitado] = useState<Resumen | null>(null);
  const { ocupado, fallo, hacer } = useAccion();
  const leer = useCallback(async () => ponerLista(await cliente.leer<Resumen[]>("/proyectos")), [cliente]);
  useEffect(() => void hacer(leer), [hacer, leer]);
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-[28px] leading-tight font-bold">Editor</h1>
        <button type="button" className="boton-principal" disabled={ocupado} onClick={() => void hacer(async () => abrir(await crearProyecto(cliente, `Proyecto ${(lista?.[0]?.id ?? 0) + 1}`, vacio())))}>
          Proyecto nuevo
        </button>
      </header>
      {previo && <CajaFallo fallo={previo} />}
      {fallo && <CajaFallo fallo={fallo} />}
      {quitado && (
        <Aviso>
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-auto">Se quitó «{quitado.nombre}» de la lista. No se borró ningún video.</span>
            <button type="button" className="boton-texto" onClick={() => void hacer(async () => { await cliente.hacer(`/proyectos/${quitado.id}/restaurar`); ponerQuitado(null); await leer(); })}>Deshacer</button>
          </div>
        </Aviso>
      )}
      {lista?.length === 0 && <p className="text-suave">Crea un proyecto, o abre en el editor un video desde Crear o la lista de Unir.</p>}
      <ul>
        {lista?.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-3 border-t border-carril py-3">
            <div className="min-w-48 flex-1">
              <h2 className="font-semibold break-words">{p.nombre}</h2>
              <p className="text-sm text-suave">{plural(p.clips, "clip")}, {tiempo(p.duracion)}. Último cambio: {fecha(p.actualizado)}</p>
            </div>
            <button type="button" className="boton" aria-label={`Abrir ${p.nombre}`} onClick={() => abrir(p.id)}>Abrir</button>
            <button type="button" className="boton-texto" aria-label={`Quitar ${p.nombre}`} onClick={() => void hacer(async () => { await cliente.hacer(`/proyectos/${p.id}/quitar`); ponerQuitado(p); await leer(); })}>Quitar</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

type Panel = "archivos" | "ajustes" | "exportar" | "subtitulos" | "voz" | "mezcla";
/** Lo que se oye: si cambia mientras se escucha, los subtítulos pueden quedar descolocados. */
const sonido = (d: Documento) => JSON.stringify([d.fps, d.pistas.map((p) => p.muda), d.clips.filter((c) => c.medio).map((c) => [c.medio, c.pista, c.inicio, c.dura, c.desde, c.velocidad, c.mudo])]);
const escribe = (e: EventTarget | null) => e instanceof HTMLElement && (e.matches("textarea, select, [contenteditable]") || (e instanceof HTMLInputElement && !["checkbox", "radio"].includes(e.type)));

function Mesa({ proyecto, visible, salir, irAModelos }: { proyecto: Proyecto; visible: boolean; salir: () => void; irAModelos: () => void }) {
  const { cliente, estado } = useServicio();
  const { doc, editar, deshacer, rehacer, hayAtras, hayAdelante, guardado, fallo } = useHistorial(proyecto, cliente);
  const [elegido, ponerElegido] = useState<number | null>(null);
  const [pistaElegida, ponerPistaElegida] = useState<number | null>(null);
  const [panel, ponerPanel] = useState<Panel>(doc.clips.length ? "ajustes" : "archivos");
  const [zoom, ponerZoom] = useState(60);
  const [conIman, ponerIman] = useState(true);
  const [medios, ponerMedios] = useState<Medios>({});
  const [dialogo, ponerDialogo] = useState<"atajos" | "versiones" | null>(null);
  const [fallos, ponerFallos] = useState<Fallo[]>([]);
  const [encima, ponerEncima] = useState(false);
  const [mensaje, ponerMensaje] = useState("");
  const importar = useAccion();
  const lienzo = useRef<HTMLCanvasElement>(null);
  const reproductor = useRef<Reproductor | null>(null);
  const f = ritmo(doc.fps);
  const clip = doc.clips.find((c) => c.id === elegido) ?? null;
  const pista = doc.pistas.find((p) => p.id === pistaElegida) ?? null;

  const conCliente = useRef(cliente);
  conCliente.current = cliente;
  useLayoutEffect(() => {
    const r = new Reproductor(lienzo.current!, (ruta) => conCliente.current.direccion(ruta));
    reproductor.current = r;
    if (import.meta.env.MODE !== "test") Object.assign(window, { reproductor: r }); // lo miran las pruebas de la ventana
    void cargarLetras().then(r.redibujar);
    return () => {
      r.cerrar();
      reproductor.current = null;
    };
  }, []);
  useEffect(() => reproductor.current?.poner(doc, medios), [doc, medios]);
  useEffect(() => {
    if (!visible) reproductor.current?.pausar();
  }, [visible]);
  const lado = useRef<HTMLElement>(null);
  useEffect(() => void (lado.current && (lado.current.scrollTop = 0)), [panel]);

  // Datos de los archivos y sus copias ligeras. Con un servicio nuevo, las direcciones cambian.
  const juntar = useCallback((nuevos: Medio[]) => ponerMedios((m) => ({ ...m, ...Object.fromEntries(nuevos.map((x) => [x.id, m[x.id]?.ligera?.estado === "lista" ? { ...x, ligera: m[x.id]!.ligera } : x])) })), []);
  const ids = useMemo(() => JSON.stringify([...new Set([...doc.biblioteca, ...doc.clips.flatMap((c) => c.medio ?? [])])].sort((a, b) => a - b)), [doc]);
  const { hacer: hacerImportar } = importar;
  useEffect(() => ponerMedios((m) => Object.fromEntries(Object.entries(m).map(([k, x]) => [k, { ...x, ligera: undefined }]))), [cliente]);
  useEffect(() => {
    if (ids === "[]") return;
    let vivo = true;
    cliente.hacer<Medio[]>("/medios/preparar", { medios: JSON.parse(ids) }).then((r) => vivo && juntar(r), (e) => vivo && ponerFallos([comoFallo(e)]));
    return () => {
      vivo = false;
    };
  }, [cliente, ids, juntar]);
  useEffect(() => {
    if (estado.medios) ponerMedios((m) => ({ ...m, ...estado.medios }));
  }, [estado.medios]);

  // Al terminar de escuchar, los subtítulos entran solos aunque se esté en otro panel.
  const [esperados, ponerEsperados] = useState<{ vuelta: number; sonido: string } | null>(null);
  const actual = useRef(doc);
  actual.current = doc;
  const tr = estado.transcripcion;
  useEffect(() => {
    if (!esperados || tr?.vuelta !== esperados.vuelta || tr.estado === "en_marcha") return;
    ponerEsperados(null);
    if (tr.estado !== "terminada") return;
    cliente.leer<{ subtitulos: Subtitulo[] }>(`/subtitulos/${tr.id}`).then((r) => {
      editar((d) => O.ponerSubtitulos(d, r.subtitulos));
      ponerElegido(null);
      ponerMensaje(`Subtítulos creados: ${r.subtitulos.length}.`);
      if (sonido(actual.current) !== esperados.sonido) ponerFallos([{ causa: "El montaje cambió mientras se creaban los subtítulos.", que_hacer: "Comprueba que coinciden con la voz. Si no, vuelve a crearlos." }]);
    }, (e) => ponerFallos([comoFallo(e)]));
  }, [tr, esperados, cliente, editar]);
  const clienteDe = useRef(cliente);
  useEffect(() => {
    if (clienteDe.current === cliente) return;
    clienteDe.current = cliente;
    ponerEsperados((e) => {
      if (e) ponerFallos([{ causa: "Los subtítulos se interrumpieron al reiniciarse el servicio.", que_hacer: "Vuelve a crearlos. El montaje no cambió." }]);
      return null;
    });
  }, [cliente]);

  const cursor = () => reproductor.current?.cuadro ?? 0;
  const elegir = useCallback((id: number | null) => {
    ponerElegido(id);
    ponerPistaElegida(null);
    const c = actual.current.clips.find((x) => x.id === id);
    // Un subtítulo se edita también en su lista: si está abierta, no se cambia de panel.
    if (id != null) ponerPanel((p) => (p === "subtitulos" && c && tipoDe(actual.current, c) === "subtitulos" ? p : "ajustes"));
  }, []);
  /** Edición que además elige un clip. */
  const con = (r: [Documento, number]) => {
    editar(() => r[0]);
    elegir(r[1]);
  };
  const sumar = useCallback(
    (rutas: string[]) =>
      void hacerImportar(async () => {
        const r = await conCliente.current.hacer<{ medios: Medio[]; fallos: Fallo[] }>("/medios", { rutas, con_sonidos: true });
        juntar(r.medios);
        editar((d) => O.agregarABiblioteca(d, r.medios.map((m) => m.id)));
        ponerFallos(r.fallos);
        ponerPanel("archivos");
        ponerMensaje(r.medios.length ? `${plural(r.medios.length, "archivo importado", "archivos importados")}.` : "");
      }),
    [editar, hacerImportar, juntar],
  );
  useEffect(() => (visible ? alArrastrar(ponerEncima, (rutas) => rutas.length && sumar(rutas)) : undefined), [visible, sumar]);
  const pedirArchivos = () => void elegirArchivos().then((r) => r?.length && sumar(r));

  function dividir() {
    const n = cursor();
    const c = clip && clip.inicio < n && fin(clip) > n ? clip : [...doc.pistas].reverse().filter((p) => p.tipo === "video").flatMap((p) => enPista(doc, p.id)).find((x) => x.inicio < n && fin(x) > n);
    const d = c ? O.dividir(doc, c.id, n) : doc;
    if (d === doc) return ponerMensaje("Lleva el cursor al interior de un clip, fuera de sus transiciones, para dividirlo.");
    editar(() => d);
    elegir(d.clips.at(-1)!.id);
    ponerMensaje("Clip dividido.");
  }
  function borrar(juntarHueco: boolean) {
    if (!clip) return;
    editar((d) => O.borrar(d, clip.id, juntarHueco));
    ponerElegido(null);
    ponerMensaje("Clip borrado de la línea de tiempo.");
  }
  const editarClip = (g: (d: Documento, id: number) => Documento) => clip && editar((d) => g(d, clip.id));
  const ajustar = () => {
    const ancho = document.querySelector("[data-linea]")?.clientWidth ?? 1000;
    ponerZoom(Math.min(ZOOM[1], Math.max(ZOOM[0], (ancho - 240) / Math.max(1, total(doc) / f))));
  };
  const cambiarZoom = (k: number) => ponerZoom((z) => Math.min(ZOOM[1], Math.max(ZOOM[0], z * k)));

  function atajo(e: KeyboardEvent): boolean {
    const r = reproductor.current;
    const t = e.key.toLowerCase();
    if (!r) return false;
    if (e.ctrlKey || e.metaKey) {
      if (t === "z") e.shiftKey ? rehacer() : deshacer();
      else if (t === "y") rehacer();
      else if (t === "d" && clip) con(O.duplicar(doc, clip.id));
      else return false;
      return true;
    }
    if (e.altKey) {
      if (t === "arrowleft" || t === "arrowright") {
        const s = t === "arrowleft" ? -1 : 1;
        // Si está pegado a un vecino, cambia de sitio con él.
        editarClip((d, id) => {
          const c = d.clips.find((x) => x.id === id)!;
          const m = O.mover(d, id, c.inicio + s * (e.shiftKey ? 1 : Math.round(f / 2)));
          return m.clips.find((x) => x.id === id)!.inicio === c.inicio ? O.intercambiar(d, id, s) : m;
        });
        return true;
      }
      return false;
    }
    const enBoton = e.target instanceof HTMLElement && !!e.target.closest("button, summary, a, label") && !e.target.closest("[data-clip]");
    switch (t) {
      case " ":
        if (enBoton) return false;
        r.sonando ? r.pausar() : r.reproducir();
        break;
      case "arrowleft":
      case "arrowright":
        if (e.target instanceof HTMLInputElement) return false;
        r.ir(r.cuadro + (t === "arrowleft" ? -1 : 1) * (e.shiftKey ? Math.round(f) : 1));
        break;
      case "home": r.ir(0); break;
      case "end": r.ir(total(doc)); break;
      case "s": dividir(); break;
      case "delete": case "backspace": borrar(e.shiftKey); break;
      case "q": editarClip((d, id) => O.recortarInicio(d, id, r.cuadro)); break;
      case "w": editarClip((d, id) => O.recortarFin(d, id, r.cuadro, medios)); break;
      case "m": if (clip?.medio) editarClip((d, id) => O.cambiar(d, id, { mudo: !clip.mudo })); break;
      case "t": con(O.agregarTexto(doc, r.cuadro)); break;
      case "n": ponerIman((x) => !x); break;
      case "+": case "=": cambiarZoom(1.4); break;
      case "-": cambiarZoom(1 / 1.4); break;
      case "0": ajustar(); break;
      case "escape": elegir(null); break;
      default: return false;
    }
    return true;
  }
  const conAtajo = useRef(atajo);
  conAtajo.current = atajo;
  useEffect(() => {
    if (!visible || dialogo) return;
    const f = (e: KeyboardEvent) => {
      if (e.defaultPrevented || escribe(e.target) || document.querySelector("dialog[open]")) return;
      if (conAtajo.current(e)) e.preventDefault();
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [visible, dialogo]);

  /** En la imagen: un clic elige lo que hay debajo; arrastrar lo mueve. */
  function tocar(e: Puntero<HTMLCanvasElement>) {
    if (e.button) return;
    const l = e.currentTarget;
    const caja = l.getBoundingClientRect();
    const id = reproductor.current?.enPunto(((e.clientX - caja.left) / caja.width) * l.width, ((e.clientY - caja.top) / caja.height) * l.height) ?? null;
    elegir(id);
    const c = doc.clips.find((x) => x.id === id);
    if (!c) return;
    l.setPointerCapture(e.pointerId);
    const [x0, y0] = [e.clientX, e.clientY];
    let movido = false;
    const pegar = (n: number) => (Math.abs(n) < 0.012 ? 0 : Math.max(-1, Math.min(1, Number(n.toFixed(4)))));
    const sigue = (ev: PointerEvent) => {
      const [dx, dy] = [ev.clientX - x0, ev.clientY - y0];
      if (!movido && Math.hypot(dx, dy) < 4) return;
      movido = true;
      const sitio = { x: pegar(c.x + dx / caja.width), y: pegar(c.y + dy / caja.height) };
      editar((d) => (tipoDe(d, c) === "subtitulos" ? O.cambiarAspecto(d, sitio) : O.cambiar(d, c.id, sitio)), `${c.id}:arrastre:${x0},${y0}`);
    };
    l.addEventListener("pointermove", sigue);
    l.addEventListener("lostpointercapture", () => l.removeEventListener("pointermove", sigue), { once: true });
  }

  const n = total(doc);
  return (
    <div className="flex flex-col gap-4">
      {encima && <div aria-hidden className="pointer-events-none fixed inset-3 z-40 grid place-items-center rounded-2xl border-2 border-dashed border-ambar bg-fondo/85 text-xl font-bold">Suelta los archivos para importarlos</div>}
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="sr-only">Editor: {proyecto.nombre}</h1>
        <Nombre proyecto={proyecto} />
        <p role="status" className="mr-auto px-2 text-sm text-suave">{fallo ? "Sin guardar" : guardado ? "Guardado" : "Guardando…"}</p>
        <button type="button" className="boton" onClick={() => ponerDialogo("atajos")}>Atajos</button>
        <button type="button" className="boton" onClick={() => ponerDialogo("versiones")}>Versiones</button>
        <button type="button" className="boton" onClick={salir} disabled={!guardado}>Proyectos</button>
      </header>
      {fallo && <CajaFallo fallo={{ causa: "Los últimos cambios aún no se han guardado.", que_hacer: `${fallo.causa} Se sigue intentando; no cierres la aplicación.` }} />}
      {importar.fallo && <CajaFallo fallo={importar.fallo} />}
      {fallos.map((x, i) => <CajaFallo key={i} fallo={x} />)}
      <p role="status" className="sr-only">{mensaje}</p>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_370px]">
        <section aria-label="Vista previa" className="min-w-0 overflow-hidden rounded-xl bg-hueco">
          <canvas ref={lienzo} aria-label="Imagen del montaje en el cursor" role="img" className="mx-auto block h-[36vh] max-w-full touch-none object-contain" style={{ aspectRatio: `${doc.ancho} / ${doc.alto}`, width: "auto" }} onPointerDown={tocar} />
          <ControlesMesa reproductor={reproductor} f={f} total={n} />
        </section>
        <section ref={lado} aria-label="Panel" className="flex flex-col gap-4 rounded-xl bg-panel p-4 xl:max-h-[calc(36vh+68px)] xl:overflow-y-auto">
          <Opciones<Panel> titulo="Panel" tituloOculto columnas={3} valor={panel} elegir={ponerPanel} opciones={[{ valor: "archivos", texto: "Archivos" }, { valor: "ajustes", texto: "Ajustes" }, { valor: "exportar", texto: "Exportar" }, { valor: "subtitulos", texto: "Subtítulos" }, { valor: "voz", texto: "Voz" }, { valor: "mezcla", texto: "Mezcla" }]} />
          {panel === "archivos" && (
            <Archivos
              doc={doc} medios={medios} ocupado={importar.ocupado} importar={pedirArchivos}
              insertar={(m) => con(O.insertar(doc, m, cursor()))}
              reemplazar={(viejo) => void elegirArchivos().then((r) => { if (r?.[0]) void importar.hacer(async () => {
                const x = await cliente.hacer<{ medios: Medio[]; fallos: Fallo[] }>("/medios", { rutas: [r[0]], con_sonidos: true });
                ponerFallos(x.fallos);
                const nuevo = x.medios[0];
                if (!nuevo) return;
                if (nuevo.tipo !== medios[viejo]?.tipo) return ponerFallos([{ causa: "Ese archivo no es del mismo tipo.", que_hacer: "Elige un video para sustituir un video, o un sonido para sustituir un sonido." }]);
                juntar([nuevo]);
                editar((d) => O.reemplazarMedio(d, viejo, nuevo));
              }); })}
              generados={(clips) => void importar.hacer(async () => {
                const r = await cliente.hacer<{ medios: Medio[]; fallos: Fallo[] }>("/medios", { clips });
                juntar(r.medios);
                ponerFallos(r.fallos);
                editar((d) => r.medios.reduce((x, m) => O.insertar(x, m, 0)[0], d));
              })}
            />
          )}
          {panel === "ajustes" && (clip ? <PropiedadesClip key={clip.id} doc={doc} clip={clip} medios={medios} editar={editar} elegir={elegir} verSubtitulos={() => ponerPanel("subtitulos")} /> : pista ? <PropiedadesPista doc={doc} pista={pista} editar={editar} /> : <PropiedadesProyecto doc={doc} editar={editar} />)}
          {panel === "exportar" && <PanelExportar id={proyecto.id} doc={doc} medios={medios} />}
          {panel === "subtitulos" && (
            <PanelSubtitulos
              doc={doc} nombre={proyecto.nombre} elegido={elegido} editar={editar} irAModelos={irAModelos} cursor={cursor} avisar={ponerMensaje}
              ver={(c) => { ponerElegido(c.id); ponerPistaElegida(null); reproductor.current?.ir(c.inicio); }}
              empezar={(vuelta) => ponerEsperados({ vuelta, sonido: sonido(doc) })}
            />
          )}
          {panel === "voz" && (
            <PanelVoz irAModelos={irAModelos} alEscuchar={() => reproductor.current?.pausar()} usar={(m) => {
              juntar([m]);
              const [d, id] = O.insertarVoz(actual.current, m, cursor());
              editar(() => d);
              ponerElegido(id);
              ponerPistaElegida(null);
              ponerMensaje("Voz añadida en el cursor.");
            }} />
          )}
          {panel === "mezcla" && <PanelMezcla doc={doc} editar={editar} />}
        </section>
      </div>

      <div role="toolbar" aria-label="Edición" className="flex flex-wrap items-center gap-2">
        <button type="button" className="boton px-3" disabled={!hayAtras} onClick={deshacer}>Deshacer</button>
        <button type="button" className="boton px-3" disabled={!hayAdelante} onClick={rehacer}>Rehacer</button>
        <span aria-hidden className="h-6 w-px bg-carril" />
        <button type="button" className="boton px-3" disabled={!n} onClick={dividir}>Dividir aquí</button>
        <button type="button" className="boton px-3" disabled={!clip} onClick={() => clip && con(O.duplicar(doc, clip.id))}>Duplicar</button>
        <button type="button" className="boton px-3" disabled={!clip} onClick={() => editarClip((d, id) => O.intercambiar(d, id, -1))}>Mover antes</button>
        <button type="button" className="boton px-3" disabled={!clip} onClick={() => editarClip((d, id) => O.intercambiar(d, id, 1))}>Mover después</button>
        <button type="button" className="boton px-3" disabled={!clip} onClick={() => borrar(false)}>Borrar</button>
        <button type="button" className="boton px-3" disabled={!clip} onClick={() => borrar(true)}>Borrar y juntar</button>
        <button type="button" className="boton px-3" onClick={() => con(O.agregarTexto(doc, cursor()))}>Añadir texto</button>
        <div className="ml-auto flex items-center gap-2">
        <button type="button" className="boton px-3 aria-pressed:border-ambar aria-pressed:text-ambar" aria-pressed={conIman} onClick={() => ponerIman(!conIman)}>Imán</button>
        <input type="range" aria-label="Acercar la línea de tiempo" className="h-11 w-32" min={0} max={1} step={0.01} value={Math.log(zoom / ZOOM[0]) / Math.log(ZOOM[1] / ZOOM[0])} aria-valuetext={`${Math.round(zoom)} píxeles por segundo`} onChange={(e) => ponerZoom(ZOOM[0] * (ZOOM[1] / ZOOM[0]) ** Number(e.target.value))} />
        <button type="button" className="boton px-3" onClick={ajustar}>Ver todo</button>
        </div>
      </div>
      <Linea
        {...{ doc, medios, elegido, elegir, pistaElegida, reproductor, zoom, ponerZoom, conIman, editar }}
        elegirPista={(id) => { ponerElegido(null); ponerPistaElegida(id); ponerPanel("ajustes"); }}
        cambiarPista={(id, c) => editar((d) => O.cambiarPista(d, id, c))}
      />
      {dialogo === "atajos" && <Atajos cerrar={() => ponerDialogo(null)} />}
      {dialogo === "versiones" && <Versiones id={proyecto.id} cerrar={() => ponerDialogo(null)} volver={(d) => { editar(() => d); ponerElegido(null); ponerDialogo(null); }} />}
    </div>
  );
}

function Nombre({ proyecto }: { proyecto: Proyecto }) {
  const { cliente } = useServicio();
  const [nombre, poner] = useState(proyecto.nombre);
  const enDisco = useRef(proyecto.nombre);
  const { fallo, hacer } = useAccion();
  const guardar = () => {
    const t = nombre.trim();
    if (!t) return poner(enDisco.current);
    if (t !== enDisco.current) void hacer(async () => { await cliente.hacer(`/proyectos/${proyecto.id}`, { nombre: t }); enDisco.current = t; });
  };
  return (
    <>
      <input aria-label="Nombre del proyecto" className="campo min-h-11 w-72 max-w-full text-lg font-bold" maxLength={100} value={nombre} onChange={(e) => poner(e.target.value)} onBlur={guardar} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
      {fallo && <span role="alert" className="text-sm text-mal">{fallo.causa}</span>}
    </>
  );
}

/** El tiempo y la barra cambian en cada fotograma: se escriben directamente, sin pasar por React. */
function ControlesMesa({ reproductor, f, total: n }: { reproductor: RefObject<Reproductor | null>; f: number; total: number }) {
  const reloj = useRef<HTMLSpanElement>(null);
  const barra = useRef<HTMLInputElement>(null);
  const [sonando, ponerSonando] = useState(false);
  const [volumen, ponerVolumen] = useState(1);
  useEffect(() => reproductor.current?.escuchar((k, s) => {
    ponerSonando(s);
    if (reloj.current) reloj.current.textContent = `${instante(k, f)} / ${instante(n, f)}`;
    if (barra.current) {
      barra.current.value = String(k);
      barra.current.setAttribute("aria-valuetext", instante(k, f));
    }
  }), [reproductor, f, n]);
  const dar = (v: number) => {
    ponerVolumen(v);
    reproductor.current?.ponerVolumen(v);
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2 px-4 py-3">
      <button type="button" disabled={!n} onClick={() => (sonando ? reproductor.current?.pausar() : reproductor.current?.reproducir())} aria-label={sonando ? "Pausar" : "Reproducir"} className="grid size-11 shrink-0 place-items-center rounded-full bg-texto hover:bg-white disabled:bg-carril">
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d={sonando ? "M3 2h4v12H3zM9 2h4v12H9z" : "M4 2l10 6-10 6z"} fill="#15181c" /></svg>
      </button>
      <span ref={reloj} data-reloj className="font-mono text-[13px]" />
      <input ref={barra} type="range" aria-label="Posición en el montaje" className="h-11 min-w-32 flex-1" min={0} max={n} step={1} defaultValue={0} onChange={(e) => reproductor.current?.ir(Number(e.target.value))} />
      <button type="button" className="boton px-3" aria-pressed={!volumen} onClick={() => dar(volumen ? 0 : 1)}>{volumen ? "Silenciar" : "Activar sonido"}</button>
    </div>
  );
}

function Archivos({ doc, medios, ocupado, importar, insertar, reemplazar, generados }: {
  doc: Documento; medios: Medios; ocupado: boolean; importar: () => void; insertar: (m: Medio) => void; reemplazar: (id: number) => void; generados: (clips: number[]) => void;
}) {
  const { estado } = useServicio();
  const ids = [...new Set([...doc.biblioteca, ...doc.clips.flatMap((c) => c.medio ?? [])])];
  const videos = estado.trabajos.filter((t) => t.clips.some((c) => c.resultado)).reverse().slice(0, 30);
  return (
    <div className="flex flex-col gap-3">
      <button type="button" className="boton" disabled={ocupado} onClick={importar}>{ocupado ? "Leyendo…" : "Importar videos, música o sonidos"}</button>
      <ul>
        {ids.map((id) => {
          const m = medios[id];
          if (!m) return null;
          const l = m.ligera;
          return (
            <li key={id} className="flex items-center gap-2 border-t border-carril py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold" title={m.nombre}>{m.nombre}</p>
                {m.disponible ? (
                  <p className="text-sm text-suave">
                    {m.tipo === "sonido" ? "Sonido" : `${m.ancho} x ${m.alto}`}, {tiempo(m.duracion)}
                    {l?.estado === "preparando" && `. Preparando la vista previa, ${Math.floor((l.parte ?? 0) * 100)} %`}
                  </p>
                ) : <p role="alert" className="text-sm text-mal">El archivo cambió o ya no está.</p>}
                {l?.estado === "error" && <p role="alert" className="text-sm text-mal">{l.error!.causa} {l.error!.que_hacer}</p>}
              </div>
              {m.disponible ? <button type="button" className="boton px-3" aria-label={`Añadir ${m.nombre} a la línea de tiempo`} onClick={() => insertar(m)}>Añadir</button>
                : <button type="button" className="boton px-3" aria-label={`Localizar ${m.nombre}`} onClick={() => reemplazar(id)}>Localizar</button>}
            </li>
          );
        })}
      </ul>
      {videos.length > 0 && (
        <>
          <h2 className="font-semibold">Tus videos generados</h2>
          <ul>
            {videos.map((t) => (
              <li key={t.id} className="flex items-center gap-2 border-t border-carril py-2">
                <Miniatura clip={t.clips.find((c) => c.resultado)!} className="h-9 w-16 shrink-0" />
                <p className="line-clamp-2 min-w-0 flex-1 text-sm">{t.ve}</p>
                <button type="button" className="boton px-3" disabled={ocupado} aria-label={`Añadir el video generado: ${t.ve}`} onClick={() => generados(t.clips.filter((c) => c.resultado).map((c) => c.id))}>Añadir</button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

const ATAJOS: [string, string][] = [
  ["Espacio", "Reproducir o pausar"], ["Flechas izquierda y derecha", "Un fotograma; con Mayús, un segundo"], ["Inicio, Fin", "Ir al comienzo o al final"], ["S", "Dividir en el cursor"],
  ["Q, W", "Recortar el comienzo o el final hasta el cursor"], ["Supr", "Borrar; con Mayús, borrar y juntar"], ["Ctrl + D", "Duplicar"], ["Alt + flechas", "Mover el clip medio segundo; con Mayús, un fotograma"],
  ["Ctrl + Z, Ctrl + Y", "Deshacer, rehacer"], ["T", "Añadir texto"], ["M", "Silenciar el clip"], ["N", "Activar o quitar el imán"], ["+, -, 0", "Acercar, alejar, ver todo"], ["Ctrl + rueda", "Acercar alrededor del ratón"], ["Esc", "No elegir nada, o cancelar lo que se arrastra"],
];
function Atajos({ cerrar }: { cerrar: () => void }) {
  return (
    <Dialogo titulo="Atajos de teclado" cerrar={cerrar}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5">
        {ATAJOS.map(([t, q]) => <div key={t} className="contents"><dt className="font-mono text-[13px]">{t}</dt><dd>{q}</dd></div>)}
      </dl>
      <div className="mt-5 flex justify-end"><button type="button" className="boton-principal" autoFocus onClick={cerrar}>Cerrar</button></div>
    </Dialogo>
  );
}

function Versiones({ id, cerrar, volver }: { id: number; cerrar: () => void; volver: (d: Documento) => void }) {
  const { cliente } = useServicio();
  const [lista, poner] = useState<{ id: number; fecha: string; clips: number; duracion: number; doc: Documento }[] | null>(null);
  const { fallo, hacer } = useAccion();
  useEffect(() => void hacer(async () => poner(await cliente.leer(`/proyectos/${id}/versiones`))), [cliente, hacer, id]);
  return (
    <Dialogo titulo="Versiones guardadas" cerrar={cerrar}>
      <p className="text-suave">Se guardan las 10 últimas; los cambios hechos en un mismo minuto forman una. Volver a una se puede deshacer.</p>
      {fallo && <CajaFallo fallo={fallo} />}
      <ul className="mt-3">
        {lista?.map((v, i) => (
          <li key={v.id} className="flex items-center gap-3 border-t border-carril py-2">
            <span className="flex-1">{fecha(v.fecha)}{i === 0 && ", la actual"}<span className="block text-sm text-suave">{plural(v.clips, "clip")}, {tiempo(v.duracion)}</span></span>
            {i > 0 && <button type="button" className="boton" aria-label={`Volver a la versión de ${fecha(v.fecha)}`} onClick={() => volver(v.doc)}>Volver a esta</button>}
          </li>
        ))}
      </ul>
      <div className="mt-5 flex justify-end"><button type="button" className="boton-principal" autoFocus onClick={cerrar}>Cerrar</button></div>
    </Dialogo>
  );
}
