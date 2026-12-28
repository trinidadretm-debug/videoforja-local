import { useEffect, useId, useRef, type ReactNode } from "react";
import { mostrarRegistro } from "../servicio/plataforma";
import type { Fallo } from "../servicio/tipos";

/** Causa y solución en lenguaje sencillo; el detalle técnico queda en el registro. */
export function CajaFallo({ fallo, conRegistro = false, children }: { fallo: Fallo; conRegistro?: boolean; children?: ReactNode }) {
  return (
    <div role="alert" className="rounded-[10px] border border-mal bg-panel px-4 py-3">
      <p className="font-semibold text-mal">{fallo.causa}</p>
      <p>{fallo.que_hacer}</p>
      {(conRegistro || children) && (
        <div className="mt-2 flex flex-wrap gap-2">
          {children}
          {conRegistro && (
            <button type="button" className="boton-texto" onClick={() => void mostrarRegistro().catch(() => {})}>
              Ver el registro técnico
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function Aviso({ children }: { children: ReactNode }) {
  return <div className="rounded-[10px] border-l-4 border-ambar bg-alto px-4 py-3">{children}</div>;
}

export function Barra({ valor, etiqueta, color = "bg-ambar" }: { valor: number; etiqueta: string; color?: string }) {
  const n = Math.min(100, Math.max(0, Math.round(valor * 100)));
  return (
    <div role="progressbar" aria-label={etiqueta} aria-valuenow={n} aria-valuemin={0} aria-valuemax={100} className="h-1.5 overflow-hidden rounded-full bg-carril">
      <div className={`h-full rounded-full ${color}`} style={{ width: `${n}%` }} />
    </div>
  );
}

interface Opcion<T> {
  valor: T;
  texto: string;
  apagada?: boolean;
}

/** Grupo de opciones con radios nativos: se recorre con las flechas del teclado. */
export function Opciones<T extends string | number>({
  titulo, opciones, valor, elegir, ayuda, tituloOculto = false, columnas,
}: {
  titulo: string;
  opciones: Opcion<T>[];
  valor: T;
  elegir: (v: T) => void;
  ayuda?: ReactNode;
  tituloOculto?: boolean;
  columnas?: number;
}) {
  const nombre = useId();
  return (
    <fieldset aria-describedby={ayuda ? `${nombre}-ayuda` : undefined}>
      <legend className={tituloOculto ? "sr-only" : "mb-2 font-semibold"}>{titulo}</legend>
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${columnas ?? opciones.length}, minmax(0, 1fr))` }}>
        {opciones.map((o) => (
          <label
            key={o.valor}
            className="relative flex min-h-11 items-center justify-center rounded-lg border border-borde bg-panel px-1 text-center font-semibold hover:bg-alto has-checked:border-ambar has-checked:bg-ambar has-checked:text-sobre-ambar has-disabled:cursor-not-allowed has-disabled:border-carril has-disabled:text-suave"
          >
            <input type="radio" className="sr-only" name={nombre} checked={o.valor === valor} disabled={o.apagada} onChange={() => elegir(o.valor)} />
            {o.texto}
          </label>
        ))}
      </div>
      {ayuda && (
        <div id={`${nombre}-ayuda`} className="mt-2 text-sm text-suave">
          {ayuda}
        </div>
      )}
    </fieldset>
  );
}

export function Dialogo({ titulo, cerrar, children }: { titulo: string; cerrar: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current!;
    const antes = document.activeElement;
    d.showModal();
    return () => {
      d.close();
      if (antes instanceof HTMLElement) antes.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        cerrar();
      }}
      className="m-auto max-h-[85vh] w-[min(640px,92vw)] overflow-y-auto rounded-xl border border-borde bg-panel p-6 text-texto backdrop:bg-black/60"
    >
      <h2 id={id} className="mb-3 text-xl font-bold">
        {titulo}
      </h2>
      {children}
    </dialog>
  );
}
