import type { Evento, Fallo } from "./tipos";

export interface Conexion {
  puerto: number;
  token: string;
}

/** Un fallo que se puede mostrar tal cual: qué pasó y qué hacer. */
export class ErrorServicio extends Error implements Fallo {
  constructor(
    readonly causa: string,
    readonly que_hacer: string,
    readonly codigo = 0,
  ) {
    super(causa);
  }
}

export function comoFallo(e: unknown): Fallo {
  if (e && typeof e === "object" && "causa" in e && "que_hacer" in e) return e as Fallo;
  return { causa: "Hubo un fallo inesperado en la aplicación.", que_hacer: "Vuelve a intentarlo. Si se repite, reinicia VideoForja." };
}

export class Cliente {
  constructor(private readonly con: Conexion) {}

  /** Dirección para el reproductor; la ruta ya lleva una clave al azar que solo vale en esta sesión. */
  direccion(ruta: string): string {
    return `http://127.0.0.1:${this.con.puerto}${ruta}`;
  }

  private async enviar(metodo: string, ruta: string, cuerpo?: unknown): Promise<Response> {
    let r: Response;
    try {
      r = await fetch(`http://127.0.0.1:${this.con.puerto}/api${ruta}`, {
        method: metodo,
        headers: { Authorization: `Bearer ${this.con.token}`, "Content-Type": "application/json" },
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
      });
    } catch {
      throw new ErrorServicio("El servicio local no responde.", "Espera unos segundos; la aplicación intenta reconectarse sola.");
    }
    if (!r.ok) {
      const d = await r.json().catch(() => null);
      throw new ErrorServicio(d?.causa ?? "El servicio local devolvió un error.", d?.que_hacer ?? "Vuelve a intentarlo.", r.status);
    }
    return r;
  }

  async leer<T>(ruta: string): Promise<T> {
    return (await this.enviar("GET", ruta)).json();
  }

  /** Los cambios de los trabajos llegan por eventos, en orden; la respuesta puede llegar tarde y no se usa para eso. */
  async hacer<T>(ruta: string, cuerpo: unknown = {}): Promise<T> {
    return (await this.enviar("POST", ruta, cuerpo)).json();
  }

  async archivo(ruta: string): Promise<Blob> {
    return (await this.enviar("GET", ruta)).blob();
  }

  /** Eventos en vivo. `alCerrar` se llama una sola vez, salvo que se cierre desde aquí. */
  escuchar(alEvento: (e: Evento) => void, alCerrar: () => void): () => void {
    const ws = new WebSocket(`ws://127.0.0.1:${this.con.puerto}/ws`);
    let abierto = true;
    ws.onopen = () => ws.send(JSON.stringify({ token: this.con.token }));
    ws.onmessage = (m) => abierto && alEvento(JSON.parse(m.data));
    ws.onclose = () => {
      if (abierto) alCerrar();
      abierto = false;
    };
    return () => {
      abierto = false;
      ws.close();
    };
  }
}
