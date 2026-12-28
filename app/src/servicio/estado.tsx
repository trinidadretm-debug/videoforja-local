import { createContext, use, useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { Cliente, comoFallo } from "./cliente";
import { conectar } from "./plataforma";
import type { EstadoServicio, Evento, Fallo, FichaVoz, Motor } from "./tipos";

export function reducir(s: EstadoServicio | null, e: Evento): EstadoServicio | null {
  if (e.tipo === "estado") {
    const { tipo: _, ...estado } = e;
    return estado;
  }
  if (!s) return s;
  switch (e.tipo) {
    case "medicion":
      return { ...s, medicion: e };
    case "cola":
      return { ...s, cola: e };
    case "progreso":
      return { ...s, progreso: e };
    case "instalacion":
      return { ...s, instalacion: e };
    case "carpeta":
      return { ...s, carpeta: e };
    case "transcripcion":
      return { ...s, transcripcion: e };
    case "medio":
      return { ...s, medios: { ...s.medios, [e.medio.id]: e.medio } };
    case "avance":
      return { ...s, avance: e };
    case "exportacion": {
      const exportaciones = s.exportaciones.filter((x) => x.id !== e.exportacion.id);
      if (!e.exportacion.oculta) exportaciones.push(e.exportacion);
      return { ...s, exportaciones: exportaciones.sort((a, b) => a.id - b.id), avance: e.avance ?? (s.avance?.id === e.exportacion.id ? null : s.avance) };
    }
    case "trabajo": {
      const t = e.trabajo;
      const trabajos = s.trabajos.filter((x) => x.id !== t.id);
      if (!t.oculto) trabajos.push(t);
      trabajos.sort((a, b) => a.orden - b.orden);
      const acabado = s.progreso?.trabajo === t.id && t.estado !== "generando";
      return { ...s, trabajos, progreso: acabado ? null : s.progreso };
    }
  }
}

type Fase = { tipo: "conectando" } | { tipo: "lista" } | { tipo: "reconectando" } | { tipo: "error"; fallo: Fallo };

interface Valor {
  fase: Fase;
  cliente: Cliente | null;
  estado: EstadoServicio | null;
  motores: Motor[];
  /** Subtítulos automáticos y voces. */
  voz: FichaVoz | null;
  volverAIntentar: () => void;
}

const Contexto = createContext<Valor | null>(null);
const INTENTOS = 3;

export function ProveedorServicio({ children }: { children: ReactNode }) {
  const [fase, ponerFase] = useState<Fase>({ tipo: "conectando" });
  const [cliente, ponerCliente] = useState<Cliente | null>(null);
  const [estado, aplicar] = useReducer(reducir, null);
  const [motores, ponerMotores] = useState<Motor[]>([]);
  const [voz, ponerVoz] = useState<FichaVoz | null>(null);
  const [vuelta, ponerVuelta] = useState(0);
  const cortes = useRef(0);

  useEffect(() => {
    let vivo = true;
    let dejar = () => {};
    let espera: ReturnType<typeof setTimeout> | undefined;
    const caida = () => {
      if (!vivo) return;
      cortes.current += 1;
      if (cortes.current > INTENTOS) {
        ponerFase({ tipo: "error", fallo: { causa: "Se perdió la conexión con el servicio local.", que_hacer: "Pulsa Volver a intentar. Lo que ya estaba terminado sigue guardado." } });
        return;
      }
      ponerFase({ tipo: "reconectando" });
      espera = setTimeout(() => ponerVuelta((v) => v + 1), 500 * cortes.current);
    };
    void (async () => {
      try {
        const c = new Cliente(await conectar());
        if (!vivo) return;
        ponerCliente(c);
        dejar = c.escuchar((e) => {
          if (e.tipo === "estado") {
            cortes.current = 0;
            ponerFase({ tipo: "lista" });
          }
          aplicar(e);
        }, caida);
      } catch (e) {
        if (vivo) ponerFase({ tipo: "error", fallo: comoFallo(e) });
      }
    })();
    return () => {
      vivo = false;
      clearTimeout(espera);
      dejar();
    };
  }, [vuelta]);

  // Lo instalado cambia al terminar una instalación.
  const instalacion = estado?.instalacion?.estado;
  useEffect(() => {
    let vivo = true;
    if (cliente && instalacion !== "en_marcha") {
      cliente.leer<Motor[]>("/motores").then((m) => vivo && ponerMotores(m), () => {});
      cliente.leer<FichaVoz>("/voz").then((v) => vivo && ponerVoz(v), () => {});
    }
    return () => {
      vivo = false;
    };
  }, [cliente, instalacion]);

  const volverAIntentar = useCallback(() => {
    cortes.current = 0;
    ponerFase({ tipo: "conectando" });
    ponerVuelta((v) => v + 1);
  }, []);

  const valor = useMemo(() => ({ fase, cliente, estado, motores, voz, volverAIntentar }), [fase, cliente, estado, motores, voz, volverAIntentar]);
  return <Contexto value={valor}>{children}</Contexto>;
}

export function useConexion(): Valor {
  const v = use(Contexto);
  if (!v) throw new Error("Falta ProveedorServicio");
  return v;
}

/** Para las pantallas, que solo se muestran con el servicio conectado. */
export function useServicio() {
  const { cliente, estado, motores, voz } = useConexion();
  if (!cliente || !estado) throw new Error("El servicio no está conectado");
  return { cliente, estado, motores, voz };
}

/** Descarga un archivo del servicio y da una dirección local para mostrarlo. */
export function useArchivo(ruta: string | null, clave = ""): { url: string | null; fallo: Fallo | null } {
  const { cliente } = useConexion();
  const [r, poner] = useState<{ url: string | null; fallo: Fallo | null }>({ url: null, fallo: null });
  useEffect(() => {
    poner({ url: null, fallo: null });
    if (!cliente || !ruta) return;
    let vivo = true;
    let url = "";
    cliente.archivo(ruta).then(
      (b) => {
        if (vivo) poner({ url: (url = URL.createObjectURL(b)), fallo: null });
      },
      (e) => vivo && poner({ url: null, fallo: comoFallo(e) }),
    );
    return () => {
      vivo = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [cliente, ruta, clave]);
  return r;
}

/** Ejecuta una acción, guarda su error para mostrarlo e impide pulsarla dos veces. */
export function useAccion() {
  const [ocupado, ponerOcupado] = useState(false);
  const [fallo, ponerFallo] = useState<Fallo | null>(null);
  const enCurso = useRef(false);
  const hacer = useCallback(async (f: () => Promise<unknown>): Promise<boolean> => {
    if (enCurso.current) return false;
    enCurso.current = true;
    ponerOcupado(true);
    ponerFallo(null);
    try {
      await f();
      return true;
    } catch (e) {
      ponerFallo(comoFallo(e));
      return false;
    } finally {
      enCurso.current = false;
      ponerOcupado(false);
    }
  }, []);
  return { ocupado, fallo, hacer, olvidar: useCallback(() => ponerFallo(null), []) };
}
