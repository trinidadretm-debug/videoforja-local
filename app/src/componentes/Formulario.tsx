import { useCallback, useEffect, useRef, useState } from "react";
import { gb, plural, tiempo } from "../formato";
import { ErrorServicio } from "../servicio/cliente";
import { useAccion, useArchivo, useServicio } from "../servicio/estado";
import { alArrastrar, elegirImagen } from "../servicio/plataforma";
import type { Calidad, Estimacion, Formato, Motor } from "../servicio/tipos";
import { Carpeta } from "./Carpeta";
import { CajaFallo, Opciones } from "./basicos";

interface Borrador {
  modo: "texto" | "imagen";
  ve: string;
  oye: string;
  dice: string;
  motor: string;
  duracion: number;
  formato: Formato;
  calidad: Calidad;
  semilla: string;
  imagen: string | null;
}
const VACIO: Borrador = { modo: "texto", ve: "", oye: "", dice: "", motor: "", duracion: 5, formato: "16:9", calidad: "rapida", semilla: "", imagen: null };
const CLAVE = "borrador";
const PALABRAS_POR_CLIP = 13; // igual que en servicio/habla.py
const HABLAR = /\b(habl[aeoá]|dic[ei]|diga|grita|cuenta que|pregunta|convers|susurr|canta|speak|talk|say(s|ing)|shout|whisper|sing(s|ing)\b)/i;
const DURACIONES = [5, 10, 15, 30, 60];
const SEMILLA_MAXIMA = 2 ** 32 - 1;
// Kandinsky dice bien el inglés; en español, en cuatro de cuatro pruebas, deformó alguna palabra.
const NO_INGLES = /[^\x00-\x7F‘’“”…–—]|\b(el|la|los|las|una?|es|est[ao]s?|que|de|con|por|para|muy|hola|gracias|yo|mi|pero)\b/i;

function leerBorrador(): Borrador {
  try {
    return { ...VACIO, ...JSON.parse(localStorage.getItem(CLAVE) ?? "{}") };
  } catch {
    return VACIO;
  }
}

export function Formulario({ visible, irAModelos, alCrear }: { visible: boolean; irAModelos: () => void; alCrear: () => void }) {
  const { cliente, motores } = useServicio();
  const [b, ponerB] = useState(leerBorrador);
  const cambiar = useCallback((c: Partial<Borrador>) => ponerB((x) => ({ ...x, ...c })), []);
  const [errores, ponerErrores] = useState<{ ve?: string; semilla?: string; imagen?: string }>({});
  const [hecho, ponerHecho] = useState("");
  const { ocupado, fallo, hacer } = useAccion();
  const campoVe = useRef<HTMLTextAreaElement>(null);
  const campoSemilla = useRef<HTMLInputElement>(null);
  const botonImagen = useRef<HTMLButtonElement>(null);

  useEffect(() => localStorage.setItem(CLAVE, JSON.stringify(b)), [b]);

  const motor = motores.find((m) => m.id === b.motor) ?? motores.find((m) => !m.faltas.length) ?? motores[0];
  const conImagen = b.modo === "imagen";
  const usarImagen = useCallback(
    (id: string | null) => {
      cambiar(id ? { imagen: id, modo: "imagen" } : { imagen: null });
      ponerErrores((e) => ({ ...e, imagen: undefined }));
    },
    [cambiar],
  );

  async function generar() {
    if (!motor) return;
    const e: typeof errores = {};
    if (!b.ve.trim()) e.ve = "Describe qué se ve en el video.";
    if (b.semilla.trim() && !(/^\d+$/.test(b.semilla.trim()) && Number(b.semilla) <= SEMILLA_MAXIMA))
      e.semilla = `Escribe un número entero entre 0 y ${SEMILLA_MAXIMA}, o déjalo vacío.`;
    if (conImagen && !b.imagen) e.imagen = "Elige una imagen inicial o cambia a Desde texto.";
    ponerErrores(e);
    ponerHecho("");
    if (e.imagen) return botonImagen.current?.focus();
    if (e.ve) return campoVe.current?.focus();
    if (e.semilla) return campoSemilla.current?.focus();
    const bien = await hacer(() =>
      cliente.hacer("/trabajos", {
        motor: motor.id, ve: b.ve, oye: motor.con_sonido ? b.oye : "", dice: motor.con_sonido ? b.dice : "", formato: b.formato, calidad: b.calidad, duracion: b.duracion,
        semilla: b.semilla.trim() ? Number(b.semilla) : null, imagen_id: conImagen ? b.imagen : null,
      }),
    );
    if (bien) {
      ponerHecho("Video añadido a la cola.");
      alCrear();
    }
  }

  return (
    <form
      noValidate
      className="flex min-w-0 flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void generar();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.ctrlKey) {
          e.preventDefault();
          void generar();
        }
      }}
    >
      <h1 className="text-[28px] leading-tight font-bold">Crear video con sonido</h1>
      <Opciones
        titulo="Punto de partida" tituloOculto valor={b.modo} elegir={(modo) => cambiar({ modo })}
        opciones={[{ valor: "texto", texto: "Desde texto" }, { valor: "imagen", texto: "Desde imagen", apagada: motor && !motor.con_imagen_inicial }]}
      />
      {conImagen && <ImagenInicial id={b.imagen} elegir={usarImagen} error={errores.imagen} boton={botonImagen} />}
      <SoltarImagen activo={visible && !!motor?.con_imagen_inicial} usar={usarImagen} />

      <label className="flex flex-col gap-2 font-semibold">
        Qué se ve
        <textarea
          ref={campoVe} rows={4} maxLength={4000} className="campo resize-y" value={b.ve}
          aria-invalid={!!errores.ve} aria-describedby="ve-error ve-ayuda"
          placeholder="Un faro en la costa al atardecer. La cámara avanza despacio sobre el mar."
          onChange={(e) => {
            cambiar({ ve: e.target.value });
            if (errores.ve) ponerErrores({ ...errores, ve: undefined });
          }}
        />
        <TextoError id="ve-error" texto={errores.ve} />
        <span id="ve-ayuda" className="text-sm font-normal text-suave">
          {motor?.habla_espanol ? "Describe una sola escena: quién aparece, qué hace, la luz y la cámara." : "Puedes escribir en español, pero en inglés este modelo sigue mejor la descripción."}
        </span>
      </label>
      {motor?.con_sonido !== false && (
        <label className="flex flex-col gap-2 font-semibold">
          Qué se oye
          <textarea
            rows={3} maxLength={4000} className="campo resize-y" value={b.oye} onChange={(e) => cambiar({ oye: e.target.value })}
            placeholder="Olas contra las rocas, gaviotas a lo lejos y viento suave."
          />
        </label>
      )}
      {motor?.con_sonido !== false && <Dialogo b={b} motor={motor} cambiar={(dice) => cambiar({ dice })} />}
      <label className="flex flex-col gap-2 font-semibold">
        Modelo
        <select className="campo min-h-11" value={motor?.id ?? ""} onChange={(e) => cambiar({ motor: e.target.value })}>
          {motores.map((m) => (
            <option key={m.id} value={m.id}>
              {m.nombre}
              {m.faltas.length ? " (no disponible)" : m.con_sonido ? "" : ", sin sonido"}
            </option>
          ))}
        </select>
      </label>
      {motor?.faltas[0] && (
        <CajaFallo fallo={motor.faltas[0]}>
          <button type="button" className="boton" onClick={irAModelos}>
            Ir a Modelos
          </button>
        </CajaFallo>
      )}
      <Opciones
        titulo="Duración" valor={b.duracion} elegir={(duracion) => cambiar({ duracion })}
        opciones={DURACIONES.map((d) => ({ valor: d, texto: `${d} s` }))}
        ayuda={motor && <Plan motor={motor} duracion={b.duracion} />}
      />
      <Opciones
        titulo="Formato" valor={b.formato} elegir={(formato) => cambiar({ formato })}
        opciones={(["16:9", "9:16", "1:1"] as const).map((f) => ({ valor: f, texto: f }))}
      />
      <Opciones
        titulo="Calidad" valor={b.calidad} elegir={(calidad) => cambiar({ calidad })}
        opciones={(["rapida", "alta"] as const).map((c) => {
          const t = motor?.tamanos.find((x) => x.formato === b.formato && x.calidad === c);
          return { valor: c, texto: `${c === "rapida" ? "Rápida" : "Alta"}${t ? ` (${t.ancho} x ${t.alto})` : ""}`, apagada: !!motor && !t };
        })}
      />
      <label className="flex flex-col gap-2 font-semibold">
        Semilla
        <input
          ref={campoSemilla} inputMode="numeric" className="campo min-h-11 font-mono" value={b.semilla} placeholder="Al azar"
          aria-invalid={!!errores.semilla} aria-describedby="semilla-error semilla-ayuda"
          onChange={(e) => {
            cambiar({ semilla: e.target.value });
            if (errores.semilla) ponerErrores({ ...errores, semilla: undefined });
          }}
        />
        <TextoError id="semilla-error" texto={errores.semilla} />
        <span id="semilla-ayuda" className="text-sm font-normal text-suave">
          Repite el mismo número y los mismos ajustes para obtener un resultado parecido.
        </span>
      </label>
      {motor && <Estimado motor={motor} b={b} conImagen={conImagen} irAModelos={irAModelos} />}
      {fallo && <CajaFallo fallo={fallo} />}
      <div>
        <button type="submit" disabled={ocupado || !motor} aria-keyshortcuts="Control+Enter" className="boton-principal min-h-13 w-full text-[17px]">
          {ocupado ? "Añadiendo…" : "Generar video"}
        </button>
        <p role="status" className="mt-2 min-h-6 text-sm text-suave">
          {hecho || "También con Ctrl + Entrar."}
        </p>
      </div>
      <Carpeta />
    </form>
  );
}

function TextoError({ id, texto }: { id: string; texto?: string }) {
  return (
    <span id={id} role="alert" className="text-sm font-normal text-mal empty:hidden">
      {texto}
    </span>
  );
}

function Dialogo({ b, motor, cambiar }: { b: Borrador; motor?: Motor; cambiar: (dice: string) => void }) {
  const palabras = b.dice.trim() ? b.dice.trim().split(/\s+/).length : 0;
  const clips = motor ? clipsPara(motor, b.duracion) : 1;
  const caben = PALABRAS_POR_CLIP * clips;
  const frases = b.dice.split(/(?<=[.!?…])\s+|\n/).filter((x) => x.trim()).reduce((n, x) => n + Math.ceil(x.trim().split(/\s+/).length / PALABRAS_POR_CLIP), 0);
  const espanol = !!motor?.habla_espanol;
  const otroIdioma = !espanol && NO_INGLES.test(b.dice);
  const falta = !palabras && !b.ve.includes("<S>") && HABLAR.test(`${b.ve} ${b.oye}`);
  return (
    <label className="flex flex-col gap-2 font-semibold">
      Qué dicen
      <textarea
        rows={2} maxLength={2000} className="campo resize-y" value={b.dice} aria-describedby="dice-ayuda dice-aviso"
        placeholder={espanol ? "¡Hola! Esta manzana está muy rica." : "Hello! This apple is really good."} onChange={(e) => cambiar(e.target.value)}
      />
      <span id="dice-ayuda" className="text-sm font-normal text-suave">
        Las palabras exactas, en {espanol ? "español o en inglés" : "inglés"}. En {b.duracion} s caben unas {caben}.{clips > 1 && ` Se reparten entre los ${clips} clips; con ${clips} líneas, cada una va a su clip.`}
      </span>
      <span id="dice-aviso" role="status" className="text-sm font-normal text-ambar empty:hidden">
        {falta
          ? `Parece que alguien habla. Escribe aquí sus palabras${espanol ? "" : " en inglés"}: si no, el modelo se las inventa y puede usar otro idioma.`
          : otroIdioma
            ? "Este modelo solo habla bien en inglés; en otros idiomas suele deformar las palabras. Para español, deja esto vacío y, en el editor, silencia el clip y añade la voz desde el panel Voz."
          : palabras > caben
            ? `Son ${palabras} palabras: hablarán muy deprisa o se cortarán. Acórtalo o elige más duración.`
            : palabras && frases < clips
              ? `Son ${clips} clips y hay ${plural(frases, "frase", "frases")}. Escribe una por clip o elige menos duración: donde falten, el modelo se inventará las palabras.`
              : ""}
      </span>
    </label>
  );
}

const clipsPara = (motor: Motor, duracion: number) => Math.max(1, Math.ceil((duracion - 0.02) / motor.segundos_por_clip));

function Plan({ motor, duracion }: { motor: Motor; duracion: number }) {
  const n = clipsPara(motor, duracion);
  const cada = Math.round(motor.segundos_por_clip);
  if (n === 1) return <>Se genera un solo clip de {cada} s.</>;
  return (
    <>
      Se generan {n} clips de {cada} s, que al final se unen en un solo video.{" "}
      {motor.con_imagen_inicial ? "Cada uno empieza donde termina el anterior, pero la continuidad puede variar." : "Este modelo no enlaza un clip con otro, así que habrá saltos."}
    </>
  );
}

function Estimado({ motor, b, conImagen, irAModelos }: { motor: Motor; b: Borrador; conImagen: boolean; irAModelos: () => void }) {
  const { cliente, estado } = useServicio();
  const [e, ponerE] = useState<Estimacion | null>(null);
  const terminados = estado.trabajos.reduce((n, t) => n + t.clips.filter((c) => c.resultado).length, 0);
  useEffect(() => {
    let vivo = true;
    const q = new URLSearchParams({ motor: motor.id, formato: b.formato, calidad: b.calidad, duracion: String(b.duracion), con_imagen: String(conImagen) });
    cliente.leer<Estimacion>(`/estimacion?${q}`).then((x) => vivo && ponerE(x), () => vivo && ponerE(null));
    return () => {
      vivo = false;
    };
  }, [cliente, motor.id, b.formato, b.calidad, b.duracion, conImagen, terminados]);
  if (!e) return null;
  return (
    <div className="rounded-[10px] bg-alto px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <span className="font-semibold">Tiempo estimado</span>
        <span className="font-mono">{e.medido ? tiempo(e.segundos!) : "Sin medir"}</span>
      </div>
      <p className="text-sm text-suave">
        {e.medido ? (
          <>
            Según {plural(e.muestras!, "medición", "mediciones")} en este equipo.
            {e.vram_mib != null && ` Llegó a ${gb(e.vram_mib)} GB de VRAM y ${gb(e.ram_mib!)} GB de RAM en total.`}
          </>
        ) : (
          <>
            Aún no hay mediciones con estos ajustes.{" "}
            <button type="button" className="underline underline-offset-3 hover:text-ambar" onClick={irAModelos}>
              Medir en Modelos
            </button>
          </>
        )}
      </p>
    </div>
  );
}

function ImagenInicial({ id, elegir, error, boton }: {
  id: string | null; elegir: (id: string | null) => void; error?: string; boton: React.RefObject<HTMLButtonElement | null>;
}) {
  const { cliente } = useServicio();
  const { ocupado, fallo, hacer } = useAccion();
  const { url, fallo: falta } = useArchivo(id && `/imagenes/${id}`);
  useEffect(() => {
    if (falta instanceof ErrorServicio && falta.codigo === 404) elegir(null); // se eligió en otra sesión y no se usó
  }, [falta, elegir]);
  const buscar = () =>
    void hacer(async () => {
      const ruta = await elegirImagen();
      if (ruta) elegir((await cliente.hacer<{ id: string }>("/imagenes", { ruta })).id);
    });
  return (
    <div className="flex flex-col gap-2">
      <button
        ref={boton} type="button" disabled={ocupado} onClick={buscar} aria-describedby="imagen-error"
        className="flex min-h-24 items-center justify-center gap-4 rounded-[10px] border-[1.5px] border-dashed border-borde bg-panel p-3 hover:bg-alto"
      >
        {url && <img src={url} alt="Imagen inicial elegida" className="max-h-40 max-w-[50%] rounded-md object-contain" />}
        <span>{ocupado ? "Comprobando la imagen…" : url ? "Cambiar la imagen" : "Arrastra una imagen o elige un archivo"}</span>
      </button>
      <span className="text-sm text-suave">PNG, JPG o WebP. Se recorta por el centro para ajustarla al formato.</span>
      <TextoError id="imagen-error" texto={error} />
      {fallo && <CajaFallo fallo={fallo} />}
    </div>
  );
}

function SoltarImagen({ activo, usar }: { activo: boolean; usar: (id: string) => void }) {
  const { cliente } = useServicio();
  const [encima, ponerEncima] = useState(false);
  const { fallo, hacer } = useAccion();
  useEffect(() => {
    if (!activo) return;
    return alArrastrar(ponerEncima, (rutas) => {
      if (rutas[0]) void hacer(async () => usar((await cliente.hacer<{ id: string }>("/imagenes", { ruta: rutas[0] })).id));
    });
  }, [activo, cliente, usar, hacer]);
  return (
    <>
      {encima && (
        <div aria-hidden className="pointer-events-none fixed inset-3 z-20 grid place-items-center rounded-2xl border-2 border-dashed border-ambar bg-fondo/85 text-xl font-bold">
          Suelta la imagen para empezar desde ella
        </div>
      )}
      {fallo && <CajaFallo fallo={fallo} />}
    </>
  );
}
