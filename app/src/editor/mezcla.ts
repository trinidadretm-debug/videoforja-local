/** Bajar la música cuando hay voz. Las mismas cuentas que servicio/editor/mezcla.py, que hace el video final. */
import { esSonido, fin, ritmo, type Documento, type Medios } from "./modelo";

const ATAQUE = 0.25;
const SUELTA = 0.6;
const HUECO = 1;
export type Tramo = [number, number];

export function juntar(tramos: Tramo[]): Tramo[] {
  const r: Tramo[] = [];
  for (const [a, b] of [...tramos].sort((x, y) => x[0] - y[0] || x[1] - y[1])) {
    const u = r.at(-1);
    if (u && a - u[1] < HUECO) u[1] = Math.max(b, u[1]);
    else r.push([a, b]);
  }
  return r;
}

/** Segundos del proyecto en que se oye hablar. Vacío si no hay música que bajar. */
export function tramosDeVoz(d: Documento, medios: Medios): Tramo[] {
  const pistas = new Map(d.pistas.map((p) => [p.id, p]));
  const oidos = d.clips.filter((c) => {
    const p = pistas.get(c.pista)!;
    return c.medio && !c.mudo && !p.muda && medios[c.medio]?.con_sonido && c.volumen * p.volumen > 0;
  });
  if (!oidos.some((c) => pistas.get(c.pista)!.tipo === "musica" && pistas.get(c.pista)!.baja < 1)) return [];
  const f = ritmo(d.fps);
  return juntar(
    oidos.filter((c) => pistas.get(c.pista)!.voz && pistas.get(c.pista)!.tipo !== "musica").flatMap((c) => {
      const [ini, final] = [c.inicio / f, fin(c) / f];
      return (medios[c.medio!]!.ligera?.voz ?? [])
        .map(([a, b]): Tramo => [Math.max(ini, ini + (a - c.desde) / c.velocidad), Math.min(final, ini + (b - c.desde) / c.velocidad)])
        .filter(([a, b]) => b > a);
    }),
  );
}

/** Volumen de una pista de música en el segundo `t`. */
export function conVoz(tramos: Tramo[], baja: number, t: number): number {
  let nivel = 0;
  for (const [a, b] of tramos) {
    if (a - ATAQUE > t) break;
    if (b + SUELTA < t) continue;
    nivel = Math.max(nivel, t < a ? (t - a + ATAQUE) / ATAQUE : t > b ? 1 - (t - b) / SUELTA : 1);
  }
  return 1 - (1 - baja) * Math.min(1, Math.max(0, nivel));
}

/** Pistas que pueden sonar: todas menos las escritas. */
export const sonoras = (d: Documento) => d.pistas.filter((p) => p.tipo === "video" || esSonido(p.tipo));
