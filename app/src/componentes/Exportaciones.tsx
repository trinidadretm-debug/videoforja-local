import { plural, reloj, tamano, tiempo } from "../formato";
import { useAccion, useServicio } from "../servicio/estado";
import { mostrarExportado } from "../servicio/plataforma";
import type { Exportacion } from "../servicio/tipos";
import { Barra, CajaFallo } from "./basicos";

export const EN_MARCHA = ["en_cola", "exportando", "guardando"];

export function Exportaciones({ ver }: { ver?: (e: Exportacion) => void }) {
  const { cliente, estado } = useServicio();
  const { fallo, hacer } = useAccion();
  const lista = [...estado.exportaciones].reverse();
  const accion = (e: Exportacion, que: string) => void hacer(() => cliente.hacer(`/exportaciones/${e.id}/${que}`));
  if (!lista.length) return null;
  return (
    <section aria-labelledby="titulo-exportaciones">
      <h2 id="titulo-exportaciones" className="pb-2 text-[19px] font-bold">Exportaciones</h2>
      {fallo && <CajaFallo fallo={fallo} />}
      <ul>
        {lista.map((e) => {
          const r = e.resultado;
          const avance = estado.avance?.id === e.id ? estado.avance : null;
          return (
            <li key={e.id} className="flex flex-wrap items-center gap-x-3.5 gap-y-1 border-t border-carril py-3">
              <div className="min-w-48 flex-1">
                <h3 className="font-semibold break-all" title={e.destino}>{e.nombre}</h3>
                {e.estado === "en_cola" && <p className="text-sm text-suave">En espera</p>}
                {(e.estado === "exportando" || e.estado === "guardando") && (
                  <div className="flex flex-col gap-1.5">
                    <p className="text-sm">
                      {avance?.etapa ?? "Preparando"}
                      {avance?.parte != null && <span className="font-mono text-[13px]"> {Math.floor(avance.parte * 100)} %</span>}
                    </p>
                    {avance?.parte != null && <Barra valor={avance.parte} etiqueta={`Exportando ${e.nombre}`} />}
                  </div>
                )}
                {e.estado === "terminada" && r && (
                  <p className="text-sm text-suave">
                    {e.disponible === false ? "El archivo ya no está en su carpeta. " : ""}
                    {reloj(r.duracion)}, {r.ancho} x {r.alto}, {tamano(r.bytes)}. {r.sin_recodificar ? "Imagen sin recodificar" : r.codificador === "CPU" ? "Hecho con el procesador" : `Hecho con la GPU ${r.codificador}`}, en {tiempo(r.segundos)}.
                  </p>
                )}
                {r?.notas.map((n) => <p key={n} className="text-sm text-ambar">{n}</p>)}
                {e.estado === "cancelada" && <p className="text-sm text-suave">Cancelada</p>}
                {e.estado === "interrumpida" && <p className="text-sm text-ambar">Quedó a medias al cerrarse la aplicación. Los videos originales están intactos.</p>}
                {e.error && (
                  <p role="alert" className="text-sm">
                    <span className="text-mal">{e.error.causa}</span> {e.error.que_hacer}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap">
                {e.url && e.disponible && (
                  <>
                    {ver && <button type="button" className="boton-texto" aria-label={`Ver ${e.nombre}`} onClick={() => ver(e)}>Ver</button>}
                    <button type="button" className="boton-texto" aria-label={`Mostrar en la carpeta: ${e.nombre}`} onClick={() => void hacer(() => mostrarExportado(e.destino))}>
                      Mostrar en la carpeta
                    </button>
                  </>
                )}
                {["error", "cancelada", "interrumpida"].includes(e.estado) && (
                  <button type="button" className="boton-texto" aria-label={`Reintentar ${e.nombre}`} onClick={() => accion(e, "reintentar")}>Reintentar</button>
                )}
                {EN_MARCHA.includes(e.estado) ? (
                  <button type="button" className="boton-texto" aria-label={`Cancelar ${e.nombre}`} disabled={e.estado === "guardando"} onClick={() => accion(e, "cancelar")}>Cancelar</button>
                ) : (
                  <button type="button" className="boton-texto" aria-label={`Quitar de la lista ${e.nombre}`} onClick={() => accion(e, "quitar")}>Quitar</button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="sr-only" role="status">{plural(lista.filter((e) => e.estado === "terminada").length, "exportación terminada", "exportaciones terminadas")}</p>
    </section>
  );
}
