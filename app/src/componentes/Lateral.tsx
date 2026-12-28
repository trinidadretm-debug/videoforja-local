import marca from "../marca.svg?no-inline";
import { gb } from "../formato";
import { useAccion, useServicio } from "../servicio/estado";
import { abrirManual } from "../servicio/plataforma";
import { Barra } from "./basicos";

export type Pantalla = "crear" | "unir" | "editor" | "modelos";
const PANTALLAS: [Pantalla, string][] = [["crear", "Crear"], ["unir", "Unir y editar"], ["modelos", "Modelos"]];

export function Lateral({ pantalla, ir }: { pantalla: Pantalla; ir: (p: Pantalla) => void }) {
  const { cliente, estado } = useServicio();
  const { equipo, medicion: m } = estado;
  const { ocupado, fallo, hacer } = useAccion();
  const generando = estado.trabajos.some((t) => t.estado === "generando");
  return (
    <nav aria-label="Principal" className="flex shrink-0 flex-col gap-1.5 bg-panel px-4 py-5 lg:sticky lg:top-0 lg:h-screen lg:w-60 lg:overflow-y-auto lg:py-6">
      <div className="flex items-center gap-3 px-2 pb-2 lg:pb-5">
        <img src={marca} alt="" width={44} height={44} />
        <div>
          <div className="text-lg leading-tight font-bold whitespace-nowrap">VideoForja Local</div>
          <div className="text-[13px] text-suave">Versión {__VERSION__}</div>
        </div>
      </div>
      <div className="flex gap-1.5 lg:flex-col">
        {PANTALLAS.map(([id, texto]) => (
          <button
            key={id}
            type="button"
            aria-current={(pantalla === "editor" ? "unir" : pantalla) === id ? "page" : undefined}
            onClick={() => ir(id)}
            className="flex min-h-11 flex-1 items-center rounded-lg px-3 text-left hover:bg-alto aria-[current]:bg-ambar aria-[current]:font-semibold aria-[current]:text-sobre-ambar lg:flex-none"
          >
            {texto}
          </button>
        ))}
      </div>
      <section aria-label="Uso del equipo" className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3.5 px-3 text-[13px] text-suave lg:mt-auto lg:grid-cols-1 lg:pt-6">
        <Medida nombre="VRAM" usado={m.vram_mib} total={equipo.vram_total_mib} color="bg-ambar" />
        <Medida nombre="RAM" usado={m.ram_mib} total={equipo.ram_total_mib} color="bg-azul" />
        <div className="flex justify-between">
          <span>Temperatura</span>
          <span className="font-mono">{m.temperatura == null ? "Sin dato" : `${m.temperatura} °C`}</span>
        </div>
        <div>
          <p>{generando ? "Motor generando" : m.motor_abierto ? "Motor abierto, en espera" : "Motor cerrado; se abre al generar"}</p>
          {m.motor_abierto && !generando && (
            <button type="button" disabled={ocupado} className="boton mt-2 w-full text-sm text-texto" onClick={() => void hacer(() => cliente.hacer("/motores/liberar"))}>
              {ocupado ? "Liberando…" : "Liberar memoria"}
            </button>
          )}
          <button type="button" className="boton-texto mt-1 -ml-2 text-sm" onClick={() => void hacer(abrirManual)}>Abrir el manual</button>
          {fallo && <p role="alert" className="mt-2 text-mal">{`${fallo.causa} ${fallo.que_hacer}`}</p>}
        </div>
      </section>
    </nav>
  );
}

function Medida({ nombre, usado, total, color }: { nombre: string; usado?: number | null; total: number | null; color: string }) {
  if (usado == null || !total)
    return (
      <div className="flex justify-between">
        <span>{nombre}</span>
        <span className="font-mono">Sin dato</span>
      </div>
    );
  return (
    <div>
      <div className="mb-1.5 flex justify-between">
        <span>{nombre}</span>
        <span className="font-mono">
          {gb(usado)} / {gb(total)} GB
        </span>
      </div>
      <Barra valor={usado / total} etiqueta={`${nombre} en uso`} color={color} />
    </div>
  );
}
