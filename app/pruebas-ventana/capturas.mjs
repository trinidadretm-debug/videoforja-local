/** Hace las capturas del manual y de la guía con la aplicación compilada y clips ya generados.
 *  Compílala antes con --config src-tauri/prueba.json: así no choca con una VideoForja abierta.
 *  Uso: node pruebas-ventana/capturas.mjs <COPIA de una carpeta de datos> <carpeta de salida> */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { RAIZ, Ventana, dormir, hasta } from "./ventana.mjs";

const [datos, salida] = process.argv.slice(2).map((x) => resolve(x));
mkdirSync(salida, { recursive: true });
// Copia aparte: junto al compilado queda la carga del instalador, sin modelos.
mkdirSync(join(RAIZ, "app/src-tauri/target/capturas"), { recursive: true });
copyFileSync(join(RAIZ, "app/src-tauri/target/x86_64-pc-windows-msvc/release/videoforja.exe"), join(RAIZ, "app/src-tauri/target/capturas/videoforja.exe"));
const v = new Ventana(datos, "capturas");
const rol = (r, name, exact = true) => v.pag.getByRole(r, { name, exact });
const panel = (n) => rol("radio", n).check({ force: true });
const api = async (ruta, cuerpo) => {
  const c = v.conexion();
  const r = await fetch(`http://127.0.0.1:${c.puerto}/api${ruta}`, { method: cuerpo ? "POST" : "GET", body: cuerpo && JSON.stringify(cuerpo), headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" } });
  if (!r.ok) throw new Error(await r.text());
  return r.json();
};
async function foto(nombre, entera = false) {
  await v.pag.mouse.move(700, 5);
  await v.pag.evaluate(() => {
    scrollTo(0, 0);
    document.activeElement?.blur();
    for (const x of document.querySelectorAll("textarea")) x.spellcheck = false;
    // Las imágenes se publican: una carpeta de ejemplo en vez de la de quien las hace.
    for (const x of document.querySelectorAll("[aria-label='Carpeta de los videos'] span")) x.textContent = "D:\\VideoForja\\datos\\exportados";
  });
  await dormir(400);
  const png = join(salida, `${nombre}.png`);
  await v.pag.screenshot({ path: png, fullPage: entera });
  execFileSync(join(RAIZ, "motor/ffmpeg/bin/ffmpeg.exe"), ["-v", "error", "-y", "-i", png, "-c:v", "libwebp", "-quality", "88", join(salida, `${nombre}.webp`)]);
  rmSync(png);
}
const asentado = () => hasta(() => v.pag.evaluate(() => window.reproductor.asentado), 10000, "fotograma");

try {
  await v.abrir();
  await v.pag.evaluate(() => localStorage.clear());
  for (const t of (await v.estado()).trabajos.filter((x) => x.estado === "error")) await api(`/trabajos/${t.id}/quitar`, {});
  await v.pag.reload();
  const t = await hasta(async () => (await v.estado()).trabajos, 10000, "trabajos");
  await rol("textbox", "Qué se ve", false).fill(t[0].ve);
  await rol("textbox", "Qué se oye", false).fill(t[0].oye);
  await rol("button", `Ver: ${t[0].ve}`).first().click();
  await v.pag.locator("video").first().evaluate((x) => { x.currentTime = 2; });
  await dormir(800);
  await foto("crear", true);

  await rol("button", "Modelos").click();
  await rol("heading", "Prueba tu equipo").first().waitFor();
  await foto("modelos", true);

  const m = (await api("/medios", { clips: t.flatMap((x) => x.clips.map((c) => c.id)) })).medios;
  await api("/union", { elementos: m.map((x, i) => ({ medio: x.id, transicion: i ? "cruzado" : "corte" })) });
  await v.pag.reload();
  await rol("button", "Unir y editar").click();
  await rol("button", "Unir y exportar").waitFor();
  await dormir(1200);
  await foto("unir", true);

  await rol("button", "Abrir en el editor").click();
  await rol("region", "Línea de tiempo").waitFor();
  await hasta(() => v.pag.evaluate(() => ((l) => l.length && l.every((x) => x.ligera?.estado === "lista"))(Object.values(window.reproductor.medios))), 60000, "copias ligeras");
  await v.pag.evaluate(() => window.reproductor.ir(20));
  await rol("button", "Añadir texto").click();
  await rol("textbox", "Texto").fill("Hecho en casa");
  await rol("button", "Ver todo").click();
  await asentado();
  await foto("editor");

  await v.pag.evaluate(() => window.reproductor.ir(110));
  await panel("Voz");
  await rol("textbox", "Texto que se dirá").fill("El tranvía rojo cruza la ciudad bajo la lluvia. Mientras tanto, el faro ilumina la costa.");
  await rol("button", "Escuchar").click();
  await hasta(() => v.pag.evaluate(() => { const a = document.querySelector("audio"); return a && a.duration > 1; }), 40000, "voz");
  await rol("button", "Añadir en el cursor").click();
  await asentado();
  await foto("voz");

  await panel("Subtítulos");
  await rol("combobox", "Idioma").selectOption("es");
  await rol("combobox", "Escuchar").selectOption(await rol("combobox", "Escuchar").locator("option", { hasText: "Voz" }).first().getAttribute("value"));
  await rol("button", "Crear subtítulos").click();
  await hasta(async () => (await v.estado()).transcripcion?.estado === "terminada", 90000, "subtítulos");
  await dormir(500);
  await v.pag.evaluate(() => window.reproductor.ir(150));
  await asentado();
  await foto("subtitulos");
  await panel("Mezcla");
  await foto("mezcla");
  console.log("LISTO");
} catch (e) {
  console.log("FALLO", e.message);
  await v.pag?.screenshot({ path: join(salida, "fallo.png") }).catch(() => {});
  process.exitCode = 1;
} finally {
  await v.matar().catch(() => {});
}
