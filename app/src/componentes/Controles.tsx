import { reloj } from "../formato";

export function Controles({ sonando, alternar, en, total, buscar, mudo, volumen, ponerMudo, ponerVolumen, apagado }: {
  sonando: boolean; alternar: () => void; en: number; total: number; buscar: (s: number) => void;
  mudo: boolean; volumen: number; ponerMudo: (m: boolean) => void; ponerVolumen: (v: number) => void; apagado: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2 px-4 py-3">
      <button type="button" onClick={alternar} disabled={apagado} aria-label={sonando ? "Pausar" : "Reproducir"} className="grid size-11 shrink-0 place-items-center rounded-full bg-texto hover:bg-white disabled:bg-carril">
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <path d={sonando ? "M3 2h4v12H3zM9 2h4v12H9z" : "M4 2l10 6-10 6z"} fill="#15181c" />
        </svg>
      </button>
      <span className="font-mono text-[13px]">
        {reloj(en)} / {reloj(total)}
      </span>
      <input
        type="range" aria-label="Posición en el video" className="h-11 min-w-32 flex-1" min={0} max={total} step={0.1} value={Math.min(total, en)}
        aria-valuetext={`${reloj(en)} de ${reloj(total)}`} onChange={(e) => buscar(Number(e.target.value))}
      />
      <button type="button" className="boton px-3" aria-pressed={mudo} onClick={() => ponerMudo(!mudo)}>
        {mudo ? "Activar sonido" : "Silenciar"}
      </button>
      <input
        type="range" aria-label="Volumen" className="h-11 w-24" min={0} max={1} step={0.05} value={mudo ? 0 : volumen}
        onChange={(e) => {
          ponerVolumen(Number(e.target.value));
          ponerMudo(false);
        }}
      />
    </div>
  );
}
