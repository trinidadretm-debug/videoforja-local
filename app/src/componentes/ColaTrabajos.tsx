import { useEffect, useRef, useState } from "react";
import { plural, reloj, tiempo } from "../formato";
import { useAccion, useServicio } from "../servicio/estado";
import type { Progreso, Trabajo } from "../servicio/tipos";
import { Barra, CajaFallo } from "./basicos";
import { Miniatura } from "./Miniatura";

const ACTIVOS = ["generando", "interrumpido", "en_cola"];

export function ColaTrabajos({ enVisor, ver }: { enVisor: number | null; ver: (id: number) => void }) {
  const { cliente, estado } = useServicio();
  const { cola } = estado;
  const { ocupado, fallo, hacer } = useAccion();
  const [quitado, ponerQuitado] = useState<Trabajo | null>(null);
  const deshacer = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (quitado) deshacer.current?.focus();
  }, [quitado]);

  const pendientes = estado.trabajos.filter((t) => ACTIVOS.includes(t.estado)).sort((a, b) => ACTIVOS.indexOf(a.estado) - ACTIVOS.indexOf(b.estado) || a.orden - b.orden);
  const hechos = estado.trabajos.filter((t) => !ACTIVOS.includes(t.estado)).reverse();
  const accion = (ruta: string) => hacer(() => cliente.hacer(ruta));
  const fila = (t: Trabajo) => (
    <Fila
      key={t.id} t={t} progreso={estado.progreso?.trabajo === t.id ? estado.progreso : null} enVisor={t.id === enVisor} ver={() => ver(t.id)}
      cancelar={() => void accion(`/trabajos/${t.id}/cancelar`)}
      reintentar={() => void accion(`/trabajos/${t.id}/reintentar`)}
      quitar={() => void accion(`/trabajos/${t.id}/quitar`).then((bien) => bien && ponerQuitado(t))}
    />
  );

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="titulo-cola">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pb-2">
          <h2 id="titulo-cola" className="text-[19px] font-bold">Cola</h2>
          <span className="mr-auto text-sm text-suave">
            {cola.motivo === "manual" ? "En pausa. El clip en curso termina antes de parar." : cola.motivo === "instalando" ? "Espera a que termine la instalación." : cola.motivo === "exportando" ? "Espera a que la GPU termine una exportación." : "Guardada en disco. Si se va la luz, sigue desde aquí."}
          </span>
          {(pendientes.length > 0 || cola.motivo === "manual") && (
            <button type="button" className="boton" disabled={ocupado} onClick={() => void hacer(() => cliente.hacer(cola.motivo === "manual" ? "/cola/reanudar" : "/cola/pausar"))}>
              {cola.motivo === "manual" ? "Reanudar la cola" : "Pausar la cola"}
            </button>
          )}
        </div>
        {pendientes.length ? <ul>{pendientes.map(fila)}</ul> : <p className="border-t border-carril py-4 text-suave">No hay videos en espera.</p>}
      </section>
      {fallo && <CajaFallo fallo={fallo} />}
      {quitado && (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-[10px] bg-alto px-4 py-2">
          <span className="mr-auto">Quitado de la lista. Sus videos siguen en el disco.</span>
          <button
            ref={deshacer} type="button" className="boton-texto"
            onClick={() => void accion(`/trabajos/${quitado.id}/restaurar`).then((bien) => bien && ponerQuitado(null))}
          >
            Deshacer
          </button>
          <button type="button" className="boton-texto" onClick={() => ponerQuitado(null)}>Cerrar</button>
        </div>
      )}
      {hechos.length > 0 && (
        <section aria-labelledby="titulo-hechos">
          <h2 id="titulo-hechos" className="pb-2 text-[19px] font-bold">Terminados</h2>
          <ul>{hechos.map(fila)}</ul>
        </section>
      )}
    </div>
  );
}

function Fila({ t, progreso, enVisor, ver, cancelar, reintentar, quitar }: {
  t: Trabajo; progreso: Progreso | null; enVisor: boolean; ver: () => void; cancelar: () => void; reintentar: () => void; quitar: () => void;
}) {
  const conVideo = t.clips.filter((c) => c.resultado);
  const activo = ACTIVOS.includes(t.estado);
  return (
    <li className="flex flex-wrap items-center gap-x-3.5 gap-y-2 border-t border-carril py-3">
      <Miniatura clip={conVideo.at(-1)} />
      <div className="min-w-48 flex-1">
        <h3 className="line-clamp-2 font-semibold" title={t.ve}>{t.ve}</h3>
        <p className="text-sm text-suave">{resumen(t, conVideo.length)}</p>
        {t.estado === "generando" && <Avance p={progreso} />}
        {t.cambios.map((c) => (
          <p key={c} className="text-sm text-ambar">{c}</p>
        ))}
        {t.error && (
          <p role="alert" className="text-sm">
            <span className="text-mal">{t.error.causa}</span> {t.error.que_hacer}
          </p>
        )}
      </div>
      <div className="flex flex-wrap">
        {conVideo.length > 0 && (
          <button type="button" className="boton-texto" aria-pressed={enVisor} aria-label={`${enVisor ? "En pantalla" : "Ver"}: ${t.ve}`} onClick={ver}>
            {enVisor ? "En pantalla" : "Ver"}
          </button>
        )}
        {(t.estado === "error" || t.estado === "cancelado") && (
          <button type="button" className="boton-texto" aria-label={`Reintentar: ${t.ve}`} onClick={reintentar}>Reintentar</button>
        )}
        {activo ? (
          <button type="button" className="boton-texto" aria-label={`Cancelar: ${t.ve}`} onClick={cancelar}>Cancelar</button>
        ) : (
          <button type="button" className="boton-texto" aria-label={`Quitar de la lista: ${t.ve}`} onClick={quitar}>Quitar</button>
        )}
      </div>
    </li>
  );
}

function resumen(t: Trabajo, hechos: number): string {
  const n = t.clips.length;
  const ajustes = `${t.formato}, ${t.ancho} x ${t.alto}`;
  const parte = `${hechos} de ${plural(n, "clip")}`;
  switch (t.estado) {
    case "en_cola":
      return `En espera. ${plural(n, "clip")}, ${ajustes}`;
    case "interrumpido":
      return `Interrumpido, ${parte} en disco`;
    case "generando":
      return `${n > 1 ? `${parte} en disco. ` : ""}${ajustes}`;
    case "terminado":
      return `Listo. ${plural(n, "clip")}, ${ajustes}`;
    case "cancelado":
      return `Cancelado, ${parte} en disco`;
    case "error":
      return `No se completó, ${parte} en disco`;
  }
}

function Avance({ p }: { p: Progreso | null }) {
  const [ahora, ponerAhora] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const r = setInterval(() => ponerAhora(Date.now() / 1000), 1000);
    return () => clearInterval(r);
  }, []);
  if (!p) return <p className="text-sm">Preparando…</p>;
  const hay = p.paso != null && !!p.de;
  return (
    <div className="mt-1 flex flex-col gap-1.5">
      <p className="text-sm">
        {p.clips > 1 && `Clip ${p.indice + 1} de ${p.clips}. `}
        {p.etapa}
        {hay && `, paso ${p.paso} de ${p.de}`}.{" "}
        <span className="text-suave">
          Lleva <span className="font-mono text-[13px]">{reloj(ahora - p.inicio)}</span>
          {p.estimado ? `; suele tardar ${tiempo(p.estimado)}` : ""}
        </span>
      </p>
      {hay && <Barra valor={p.paso! / p.de!} etiqueta={`${p.etapa}, clip ${p.indice + 1}`} />}
      {p.aviso && (
        <p role="alert" className="text-sm text-ambar">
          {p.aviso.causa} {p.aviso.que_hacer}
        </p>
      )}
    </div>
  );
}
