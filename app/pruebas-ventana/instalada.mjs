/** La aplicación ya instalada, como en un equipo sin Python, Git ni FFmpeg: instala los modelos, genera, edita, exporta y se muda de carpeta.
 *  Uso: node pruebas-ventana/instalada.mjs <carpeta donde se instaló> [capturas]
 *  Si se corta, se puede repetir con la misma carpeta. Para no descargar 20 GB otra vez, enlaza los archivos ya descargados en este proyecto, menos uno pequeño, que baja de internet. */
import { existsSync, linkSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { RAIZ, Ventana, dormir, hasta, vive } from "./ventana.mjs";

let [casa, capturas] = process.argv.slice(2).map((x) => resolve(x));
if (!casa || !existsSync(join(casa, ".videoforja"))) throw new Error("Indica la carpeta donde se instaló.");
const inicio = Date.now();
let mal = 0;
const exige = (ok, texto, extra) => {
  mal += !ok;
  console.log(`[${Math.round((Date.now() - inicio) / 1000)} s]`, ok ? "BIEN" : "MAL ", texto, extra === undefined ? "" : JSON.stringify(extra));
};
const BAJAR = "bigvgan_vocoder/config.json";
for (const m of ["fase1", "voz"])
  for (const a of JSON.parse(readFileSync(join(RAIZ, `manifiestos/${m}.json`), "utf8")).archivos) {
    if (a.destino.endsWith(BAJAR) || a.destino.endsWith("ffmpeg.zip")) continue;
    mkdirSync(dirname(join(casa, a.destino)), { recursive: true });
    if (!existsSync(join(casa, a.destino))) linkSync(join(RAIZ, a.destino), join(casa, a.destino));
  }
const entorno = { PATH: "C:\\Windows\\System32;C:\\Windows", Path: "C:\\Windows\\System32;C:\\Windows", VIDEOFORJA_DATOS: "", VIDEOFORJA_GUION: "" };
let v = new Ventana(join(casa, "datos"), casa, entorno);
const rol = (r, name, exact = r !== "textbox") => v.pag.getByRole(r, { name, exact });
const foto = async (n) => capturas && (await v.pag.screenshot({ path: join(capturas, `instalada-${n}.png`), fullPage: true }));
const api = async (ruta, cuerpo) => {
  const c = v.conexion();
  const r = await fetch(`http://127.0.0.1:${c.puerto}/api${ruta}`, { method: cuerpo ? "POST" : "GET", body: cuerpo && JSON.stringify(cuerpo), headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" } });
  if (!r.ok) throw new Error(await r.text());
  return r.json();
};
async function instalar(nombre, id) {
  const t = Date.now(), tarjeta = v.pag.getByRole("article", { name: nombre });
  if (await tarjeta.getByText("Instalado", { exact: true }).isVisible()) return exige(true, `«${nombre}» ya estaba instalado`);
  await tarjeta.getByRole("button", { name: "Instalar", exact: true }).click();
  await v.pag.getByLabel(/He leído los límites/).check();
  await rol("button", "Descargar e instalar").click();
  const i = await hasta(async () => ((x) => x && x.motor === id && x.estado !== "en_marcha" && x)((await v.estado()).instalacion), 1200000, `instalar ${nombre}`);
  await tarjeta.getByText("Instalado", { exact: true }).waitFor({ timeout: 15000 });
  exige(i.estado === "terminada", `instala «${nombre}» desde la aplicación en ${Math.round((Date.now() - t) / 1000)} s`, i.error ?? undefined);
}
const hablar = (texto) => api("/voz", { texto, voz: "ald", velocidad: 1 });

try {
  await v.abrir();
  exige(true, "la aplicación instalada abre");
  await rol("button", "Modelos").click();
  await foto("modelos");
  await v.pag.getByRole("article").nth(1).waitFor();
  await instalar("Subtítulos y voces", "voz");
  await hablar("Hola, esto es una prueba.");
  exige(true, "la voz funciona recién instalada");
  await instalar("Kandinsky 6.0 Lite", "kandinsky6-lite-distill");
  exige(statSync(join(casa, "modelos/audio_vae", BAJAR)).size === 1403, "descarga de internet y verifica lo que faltaba");
  exige(!existsSync(join(casa, "motor/python-servicio")), "usa el Python que trae el instalador");

  await rol("button", "Crear").click();
  await rol("textbox", "Qué se ve").fill("A lighthouse at sunset, waves roll toward the shore.");
  await rol("textbox", "Qué se oye").fill("Waves and seagulls.");
  await v.pag.getByText("1:1", { exact: true }).click();
  await rol("button", "Generar video").click();
  await v.pag.getByText(/Generando, paso [3-9] de 10/).waitFor({ timeout: 400000 });
  await foto("generando");
  const t = await hasta(async () => ((x) => ["terminado", "error"].includes(x.estado) && x)((await v.estado()).trabajos.at(-1)), 900000, "clip");
  const r = t.clips[0].resultado;
  exige(t.estado === "terminado" && r.verificacion.correcto, "genera un clip con sonido con el modelo de verdad", r ? { ancho: r.ancho, alto: r.alto, segundos: r.segundos, pico: r.pico, cambios: t.cambios } : t.error);
  await v.pag.locator("video").evaluate(async (x) => {
    scrollTo(0, 0);
    while (x.readyState < 2) await new Promise((r) => setTimeout(r, 50));
  });
  await dormir(800);
  await foto("crear");

  await rol("button", "Abrir en el editor").click();
  await rol("region", "Línea de tiempo").waitFor();
  await v.pag.locator("[data-clip]").first().waitFor();
  await rol("radio", "Exportar").check({ force: true });
  const previas = (await v.estado()).exportaciones.length; // al repetir la prueba ya hay otras
  await rol("button", "Exportar video").click();
  const e = await hasta(async () => ((x) => x && ["terminada", "error"].includes(x.estado) && x)((await v.estado()).exportaciones[previas]), 90000, "exportación");
  exige(e.estado === "terminada" && e.resultado.ia, "el editor exporta el clip, con la marca de IA", e.error ?? undefined);

  await dormir(1000); // el fin de la exportación llega a la pantalla un instante después
  v.pedirCierre();
  await hasta(() => !vive(v.p.pid), 40000, "cierre");
  await dormir(1500);

  // La carpeta entera cambia de sitio.
  const nueva = `${casa} mudada`;
  await hasta(() => { try { renameSync(casa, nueva); return true; } catch { return false; } }, 30000, "mover la carpeta");
  casa = nueva;
  v = new Ventana(join(casa, "datos"), casa, entorno);
  await v.abrir();
  await hablar("La carpeta cambió de sitio.");
  exige(realpathSync(join(casa, "motor/base/models")) === realpathSync(join(casa, "modelos")), "al mover la carpeta, la voz sigue y el enlace a los modelos se corrige");
  await rol("button", "Regenerar este clip").click();
  await v.pag.getByText(/Generando, paso [3-9] de 10/).waitFor({ timeout: 400000 });
  const pid = v.conexion().pid;
  exige(true, "y el modelo genera desde la carpeta nueva");
  await v.matar();
  await hasta(() => !vive(pid), 30000, "fin del servicio");
  await v.abrir();
  await v.pag.getByText("Quedó un video sin terminar").waitFor();
  exige((await v.estado()).trabajos.at(-1).clips[0].resultado != null, "tras un cierre a la fuerza generando, el clip anterior se conserva y ofrece continuar");
} catch (e) {
  exige(false, e.stack);
  await foto("fallo").catch(() => {});
} finally {
  if (v.p && vive(v.p.pid)) await v.matar();
  await dormir(2000);
}
console.log("Carpeta:", casa);
process.exit(mal ? 1 : 0);
