/** Abre la aplicación de escritorio y permite manejarla desde una prueba. */
import { chromium } from "playwright-core";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
export async function hasta(f, limite = 30000, que = "condición") {
  const fin = Date.now() + limite;
  while (Date.now() < fin) {
    const v = await f();
    if (v) return v;
    await dormir(100);
  }
  throw new Error(`No se cumplió a tiempo: ${que}`);
}
const puertoLibre = () =>
  new Promise((r) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => r(port));
    });
  });
export const vive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export class Ventana {
  constructor(datos, modo = "debug", entorno = {}) {
    this.entorno = entorno;
    this.datos = datos;
    this.exe = resolve(RAIZ, "app/src-tauri/target", modo, "videoforja.exe"); // modo: debug, release o la carpeta de una instalada
    this.peticiones = new Set();
    this.consola = [];
  }
  async abrir() {
    const puerto = await puertoLibre();
    this.p = spawn(this.exe, [], {
      stdio: "ignore",
      env: { ...process.env, VIDEOFORJA_DATOS: this.datos, VIDEOFORJA_GUION: join(RAIZ, "pruebas/arrancar_prueba.py"), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${puerto}`, ...this.entorno },
    });
    this.nav = await hasta(() => chromium.connectOverCDP(`http://127.0.0.1:${puerto}`).catch(() => null), 30000, "abrir la ventana");
    this.pag = await hasta(() => this.nav.contexts()[0]?.pages()[0], 10000, "página");
    this.pag.on("request", (r) => this.peticiones.add(new URL(r.url()).origin));
    this.pag.on("response", (r) => r.status() >= 400 && this.consola.push(`${r.status()} ${new URL(r.url()).pathname}`));
    this.pag.on("console", (m) => ["error", "warning"].includes(m.type()) && this.consola.push(m.text()));
    await this.pag.getByRole("heading", { name: "Crear video con sonido" }).waitFor({ timeout: 60000 });
    return this.pag;
  }
  conexion() {
    const f = join(this.datos, "servicio.json");
    return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null;
  }
  async estado() {
    const c = this.conexion();
    return (await fetch(`http://127.0.0.1:${c.puerto}/api/estado`, { headers: { Authorization: `Bearer ${c.token}` } })).json();
  }
  /** Igual que pulsar la X de la ventana. */
  pedirCierre() {
    execFileSync("taskkill", ["/PID", String(this.p.pid)], { stdio: "ignore" });
  }
  async matar() {
    this.p.kill();
    await hasta(() => !vive(this.p.pid), 10000, "cierre forzado");
    await this.nav.close().catch(() => {});
  }
}
