import { useEffect, useRef, useState } from "react";
import { proyectoDesde } from "../editor/entrada";
import { plural, tiempo } from "../formato";
import { useAccion, useArchivo, useServicio } from "../servicio/estado";
import { mostrarClip, mostrarExportado } from "../servicio/plataforma";
import type { Medio, Trabajo, VistaUnion } from "../servicio/tipos";
import { CajaFallo, Dialogo } from "./basicos";
import { Controles } from "./Controles";
import { Miniatura } from "./Miniatura";

/** Reproduce seguidos los clips terminados de un video y permite rehacer uno solo. */
export function Visor({ trabajo, visible, alReproducir, irAUnir, abrirEnEditor }: { trabajo: Trabajo | null; visible: boolean; alReproducir: (id: number) => void; irAUnir: () => void; abrirEnEditor: (id: number) => void }) {
  const { cliente, estado, motores } = useServicio();
  const clips = trabajo?.clips.filter((c) => c.resultado) ?? [];
  const [actual, ponerActual] = useState(0);
  const [en, ponerEn] = useState(0);
  const [sonando, ponerSonando] = useState(false);
  const [mudo, ponerMudo] = useState(false);
  const [volumen, ponerVolumen] = useState(1);
  const [preguntar, ponerPreguntar] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const alCargar = useRef({ en: 0, seguir: false }); // dónde retomar al abrir otro clip
  const { ocupado, fallo, hacer } = useAccion();

  const i = Math.min(actual, Math.max(0, clips.length - 1));
  const clip = clips[i];
  const r = clip?.resultado;
  const { url, fallo: noAbre } = useArchivo(clip ? `/clips/${clip.id}/archivo` : null, r?.archivo);

  const fps = motores.find((m) => m.id === trabajo?.motor)?.fps ?? 24;
  const duraciones = clips.map((c) => c.resultado!.fotogramas / fps);
  const antes = duraciones.slice(0, i).reduce((a, b) => a + b, 0);
  const total = duraciones.reduce((a, b) => a + b, 0);

  useEffect(() => {
    if (!visible) video.current?.pause();
  }, [visible]);
  useEffect(() => {
    if (video.current) Object.assign(video.current, { muted: mudo, volume: volumen });
  }, [mudo, volumen, url]);

  function irA(indice: number, segundo: number, seguir: boolean) {
    ponerEn(segundo);
    if (indice === i && video.current) {
      video.current.currentTime = segundo;
      if (seguir) void video.current.play();
      return;
    }
    alCargar.current = { en: segundo, seguir };
    ponerActual(indice);
  }
  function buscar(segundo: number) {
    let k = 0;
    let resto = segundo;
    while (k < duraciones.length - 1 && resto >= duraciones[k]!) resto -= duraciones[k++]!;
    irA(k, resto, sonando);
  }
  function alternar() {
    if (!video.current || !trabajo) return;
    if (sonando) return video.current.pause();
    alReproducir(trabajo.id);
    if (video.current.ended && i === clips.length - 1) irA(0, 0, true);
    else void video.current.play();
  }
  async function regenerar(siguientes: boolean) {
    ponerPreguntar(false);
    await hacer(() => cliente.hacer(`/clips/${clip!.id}/regenerar`, { siguientes }));
  }

  /** Añade estos clips al final de la lista de Unir y la abre. */
  const unir = () =>
    void hacer(async () => {
      const nuevos = await cliente.hacer<{ medios: Medio[] }>("/medios", { clips: clips.map((c) => c.id) });
      const { union } = await cliente.leer<VistaUnion>("/union");
      const elementos = nuevos.medios.map((m) => ({ medio: m.id, transicion: "corte", segundos: 0.5 }));
      await cliente.hacer("/union", { ...union, elementos: [...union.elementos, ...elementos] });
      irAUnir();
    });

  const editar = () =>
    void hacer(async () => {
      const { medios } = await cliente.hacer<{ medios: Medio[] }>("/medios", { clips: clips.map((c) => c.id) });
      abrirEnEditor(await proyectoDesde(cliente, trabajo!.ve, medios.map((m) => ({ medio: m.id, transicion: "corte", segundos: 0.5 })), medios));
    });

  if (!trabajo || !clip || !r)
    return (
      <div className="grid aspect-video max-h-[60vh] w-full place-items-center rounded-xl bg-hueco p-6 text-center text-suave">Aquí se verá tu video cuando termine el primer clip.</div>
    );

  const completo = estado.exportaciones.filter((e) => e.trabajo === trabajo.id).at(-1);
  const enCola = ["en_cola", "generando", "interrumpido"].includes(trabajo.estado);
  const hayDespues = trabajo.clips.some((c) => c.indice > clip.indice && c.resultado);
  const cambiado = clip.estado !== "terminado";
  return (
    <section aria-label="Vista previa" className="flex flex-col gap-3">
      <div className="overflow-hidden rounded-xl bg-hueco">
        <video
          ref={video} src={url ?? undefined} playsInline aria-label={`Video: ${trabajo.ve}`}
          className="mx-auto block max-h-[60vh] w-full object-contain" style={{ aspectRatio: `${r.ancho} / ${r.alto}` }}
          onClick={alternar}
          onLoadedMetadata={(e) => {
            const { en, seguir } = alCargar.current;
            alCargar.current = { en: 0, seguir: false };
            e.currentTarget.currentTime = en;
            ponerEn(en);
            if (seguir) void e.currentTarget.play();
          }}
          onPlay={() => ponerSonando(true)}
          onPause={(e) => !e.currentTarget.ended && ponerSonando(false)}
          onTimeUpdate={(e) => ponerEn(e.currentTarget.currentTime)}
          onEnded={() => (i < clips.length - 1 ? irA(i + 1, 0, true) : ponerSonando(false))}
        />
        <Controles {...{ sonando, alternar, buscar, mudo, volumen, ponerMudo, ponerVolumen, total }} en={antes + en} apagado={!url} />
      </div>
      {noAbre && <CajaFallo fallo={noAbre} conRegistro />}

      {trabajo.clips.length > 1 && (
        <ul aria-label="Clips de este video" className="flex gap-2 overflow-x-auto p-1">
          {clips.map((c, k) => (
            <li key={c.id}>
              <button
                type="button" aria-pressed={k === i} aria-label={`Clip ${c.indice + 1}`} onClick={() => irA(k, 0, sonando)}
                className="flex flex-col items-center gap-1 rounded-lg border-2 border-transparent p-1 text-[13px] hover:bg-alto aria-pressed:border-ambar"
              >
                <Miniatura clip={c} className="h-[54px] w-24" />
                Clip {c.indice + 1}
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="mr-auto text-sm text-suave">
          {trabajo.clips.length > 1 && `Clip ${clip.indice + 1} de ${trabajo.clips.length}. `}
          <span className="font-mono text-[13px]">
            {r.ancho} x {r.alto}
          </span>
          , semilla <span className="font-mono text-[13px]">{r.semilla}</span>
          {r.segundos != null && <>, hecho en {tiempo(r.segundos)}</>}.
        </p>
        <div className="flex flex-wrap gap-3">
        <button
          type="button" className="boton" disabled={ocupado || enCola} title={enCola ? "Disponible cuando el trabajo salga de la cola" : undefined}
          onClick={() => (hayDespues ? ponerPreguntar(true) : void regenerar(false))}
        >
          Regenerar este clip
        </button>
        <button type="button" className="boton" onClick={() => void hacer(() => mostrarClip(r.archivo))}>
          Mostrar en la carpeta
        </button>
        <button type="button" className="boton" disabled={ocupado} onClick={unir}>
          Llevar a Unir
        </button>
        <button type="button" className="boton" disabled={ocupado} onClick={editar}>
          Abrir en el editor
        </button>
        </div>
      </div>
      {completo && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-[10px] bg-alto px-4 py-2">
          <p role="status" className="mr-auto text-sm">
            {completo.estado === "terminada" ? `Video completo de ${tiempo(completo.resultado!.duracion)}: ${completo.nombre}` : ["error", "interrumpida", "cancelada"].includes(completo.estado) ? "El video completo no se llegó a unir. Reinténtalo en Unir." : "Uniendo los clips en un solo video…"}
          </p>
          {completo.disponible && (
            <button type="button" className="boton-texto" onClick={() => void hacer(() => mostrarExportado(completo.destino))}>Mostrar el video completo</button>
          )}
        </div>
      )}
      {cambiado && <p className="text-sm text-suave">Se está haciendo otra versión de este clip. Mientras tanto ves la anterior.</p>}
      {!!r.verificacion.avisos?.length && <p className="text-sm text-ambar">Revisa este clip: {r.verificacion.avisos.join(" ")}</p>}
      {fallo && <CajaFallo fallo={fallo} />}

      {preguntar && (
        <Dialogo titulo={`Regenerar el clip ${clip.indice + 1}`} cerrar={() => ponerPreguntar(false)}>
          <p>
            Se usará una semilla nueva y la versión actual se conserva en el disco. {plural(trabajo.clips.length - clip.indice - 1, "clip")} de después{" "}
            {trabajo.clips.length - clip.indice - 1 === 1 ? "continúa" : "continúan"} desde este: si solo cambias uno, puede notarse un salto.
          </p>
          <div className="mt-5 flex flex-wrap justify-end gap-3">
            <button type="button" className="boton" onClick={() => ponerPreguntar(false)}>Cancelar</button>
            <button type="button" className="boton" onClick={() => void regenerar(true)}>Este y los siguientes</button>
            <button type="button" className="boton-principal" autoFocus onClick={() => void regenerar(false)}>Solo este clip</button>
          </div>
        </Dialogo>
      )}
    </section>
  );
}
