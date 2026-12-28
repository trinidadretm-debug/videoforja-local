const uno = new Intl.NumberFormat("es-ES", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export const gb = (mib: number) => uno.format(mib / 1024);
export const gbDescarga = (bytes: number) => `${uno.format(bytes / 1e9)} GB`;
export const tamano = (bytes: number) => (bytes < 1e9 ? `${uno.format(bytes / 1e6)} MB` : `${uno.format(bytes / 1e9)} GB`);
export const plural = (n: number, una: string, varias = `${una}s`) => `${n} ${n === 1 ? una : varias}`;

/** 83 -> «1:23» */
export function reloj(segundos: number): string {
  const s = Math.max(0, Math.floor(segundos));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** 203 -> «3 min 23 s» */
export function tiempo(segundos: number): string {
  const s = Math.round(segundos);
  if (s < 60) return `${s} s`;
  if (s >= 3600) return `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;
  return s % 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s / 60} min`;
}
