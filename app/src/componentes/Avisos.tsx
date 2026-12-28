import { useState } from "react";
import { plural } from "../formato";
import { useAccion, useServicio } from "../servicio/estado";
import { Aviso, CajaFallo } from "./basicos";

/** Lo que quedó de la sesión anterior y los avisos de la base de datos. */
export function Avisos() {
  const { cliente, estado } = useServicio();
  const { ocupado, fallo, hacer } = useAccion();
  const [visto, ponerVisto] = useState(false);
  const r = estado.recuperacion;
  const pendiente = estado.cola.motivo === "recuperacion";
  const responder = (accion: string) => void hacer(() => cliente.hacer("/recuperacion", { accion }));
  const rotos = r.archivos_incompletos.length;
  const nota = [estado.aviso, rotos ? `${plural(rotos, "clip")} de la lista ${rotos === 1 ? "falta o está incompleto" : "faltan o están incompletos"} en el disco.` : null].filter(Boolean);
  if (!pendiente && (visto || !nota.length)) return null;
  return (
    <div className="flex flex-col gap-3">
      {pendiente && (
        <Aviso>
          <h2 className="font-bold">
            {r.trabajos.length === 1 ? "Quedó un video sin terminar" : `Quedaron ${r.trabajos.length} videos sin terminar`}
          </h2>
          <p>
            {r.clips_conservados ? `${plural(r.clips_conservados, "clip terminado", "clips terminados")} se ${r.clips_conservados === 1 ? "conserva" : "conservan"}. ` : ""}
            {r.clips_por_repetir === 1 ? "Falta 1 clip." : `Faltan ${r.clips_por_repetir} clips.`} La cola espera tu decisión.
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            <button type="button" className="boton-principal" disabled={ocupado} onClick={() => responder("continuar")}>
              Continuar
            </button>
            <button type="button" className="boton" disabled={ocupado} onClick={() => responder("descartar")}>
              Cancelar lo que falta
            </button>
          </div>
        </Aviso>
      )}
      {!visto && nota.length > 0 && (
        <Aviso>
          <p>{nota.join(" ")}</p>
          <button type="button" className="boton-texto -ml-3" onClick={() => ponerVisto(true)}>
            Entendido
          </button>
        </Aviso>
      )}
      {fallo && <CajaFallo fallo={fallo} />}
    </div>
  );
}
