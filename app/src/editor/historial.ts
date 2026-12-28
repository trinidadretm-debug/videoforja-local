import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { comoFallo, type Cliente } from "../servicio/cliente";
import type { Fallo } from "../servicio/tipos";
import type { Documento, Proyecto } from "./modelo";

const JUNTAR = 800; // ms: mover un control muchas veces seguidas es un solo paso

interface Historia {
  pasado: Documento[];
  doc: Documento;
  futuro: Documento[];
  clave: string | null;
  hora: number;
}
export type Paso = { tipo: "editar"; f: (d: Documento) => Documento; clave?: string; hora: number } | { tipo: "deshacer" } | { tipo: "rehacer" };

export function avanzar(h: Historia, p: Paso): Historia {
  if (p.tipo === "deshacer") return h.pasado.length ? { ...h, pasado: h.pasado.slice(0, -1), doc: h.pasado.at(-1)!, futuro: [h.doc, ...h.futuro], clave: null } : h;
  if (p.tipo === "rehacer") return h.futuro.length ? { ...h, pasado: [...h.pasado, h.doc], doc: h.futuro[0]!, futuro: h.futuro.slice(1), clave: null } : h;
  const doc = p.f(h.doc);
  if (doc === h.doc) return h;
  const junto = !!p.clave && p.clave === h.clave && p.hora - h.hora < JUNTAR;
  return { pasado: junto ? h.pasado : [...h.pasado, h.doc], doc, futuro: [], clave: p.clave ?? null, hora: p.hora };
}
export const comenzar = (doc: Documento): Historia => ({ pasado: [], doc, futuro: [], clave: null, hora: 0 });

/** Documento con deshacer sin límite durante la sesión. Cada cambio se guarda en el momento. */
export function useHistorial(proyecto: Proyecto, cliente: Cliente) {
  const [h, dar] = useReducer(avanzar, proyecto.doc, comenzar);
  const [guardado, ponerGuardado] = useState(true);
  const [fallo, ponerFallo] = useState<Fallo | null>(null);
  const [vuelta, ponerVuelta] = useState(0);
  const enDisco = useRef(proyecto.doc);
  const actual = useRef(h.doc);
  actual.current = h.doc;
  const ocupado = useRef(false);

  useEffect(() => {
    if (enDisco.current === h.doc || ocupado.current) return;
    ocupado.current = true;
    ponerGuardado(false);
    let espera: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      try {
        while (enDisco.current !== actual.current) {
          const doc = actual.current;
          await cliente.hacer(`/proyectos/${proyecto.id}`, { doc });
          enDisco.current = doc;
        }
        ponerGuardado(true);
        ponerFallo(null);
      } catch (e) {
        ponerFallo(comoFallo(e));
        espera = setTimeout(() => ponerVuelta((v) => v + 1), 2000); // se reintenta hasta lograrlo
      } finally {
        ocupado.current = false;
      }
    })();
    return () => clearTimeout(espera);
  }, [h.doc, cliente, proyecto.id, vuelta]);

  const editar = useCallback((f: (d: Documento) => Documento, clave?: string) => dar({ tipo: "editar", f, clave, hora: Date.now() }), []);
  const deshacer = useCallback(() => dar({ tipo: "deshacer" }), []);
  const rehacer = useCallback(() => dar({ tipo: "rehacer" }), []);
  return { doc: h.doc, editar, deshacer, rehacer, hayAtras: h.pasado.length > 0, hayAdelante: h.futuro.length > 0, guardado, fallo };
}
