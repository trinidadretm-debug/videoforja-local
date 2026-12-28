import { useAccion, useServicio } from "../servicio/estado";
import { elegirCarpeta } from "../servicio/plataforma";
import { CajaFallo } from "./basicos";

/** Dónde se guardan los videos nuevos, y el botón para cambiarlo. */
export function Carpeta() {
  const { cliente, estado } = useServicio();
  const { ocupado, fallo, hacer } = useAccion();
  const { ruta, elegida, disponible } = estado.carpeta;
  const poner = (r: string | null) => cliente.hacer("/carpeta", { ruta: r });
  return (
    <section aria-label="Carpeta de los videos" className="flex flex-col gap-2">
      <p className="text-sm text-suave">
        Los videos nuevos se guardan en <span className="break-all text-texto">{ruta}</span>
      </p>
      {!disponible && <p role="alert" className="text-sm text-mal">No se encuentra esa carpeta. Conecta su disco o elige otra.</p>}
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        <button
          type="button" className="boton" disabled={ocupado}
          onClick={() => void hacer(async () => {
            const r = await elegirCarpeta("Dónde guardar los videos nuevos");
            if (r) await poner(r);
          })}
        >
          Cambiar carpeta
        </button>
        {elegida && <button type="button" className="boton-texto" disabled={ocupado} onClick={() => void hacer(() => poner(null))}>Usar la de VideoForja</button>}
      </div>
      {fallo && <CajaFallo fallo={fallo} />}
    </section>
  );
}
