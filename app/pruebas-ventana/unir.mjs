/** Unir y exportar en la aplicación de escritorio, con videos de prueba. Uso: node pruebas-ventana/unir.mjs [carpeta de capturas] */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RAIZ, Ventana, dormir, hasta, vive } from "./ventana.mjs";

const capturas = process.argv[2];
let mal = 0;
const exige = (ok, texto, extra = "") => {
  mal += !ok;
  console.log(ok ? "BIEN" : "MAL ", texto, ok ? "" : extra);
};
const datos = mkdtempSync(join(tmpdir(), "videoforja unir ñ "));
const videos = mkdtempSync(join(tmpdir(), "vídeos d'ejemplo "));
const ff = (...a) => execFileSync(join(RAIZ, "motor/ffmpeg/bin/ffmpeg.exe"), ["-v", "error", "-y", ...a]);
const v = new Ventana(datos);
const foto = async (n) => capturas && (await v.pag.screenshot({ path: join(capturas, `unir-${n}.png`), fullPage: true }));
const rol = (r, name, exact = true) => v.pag.getByRole(r, { name, exact });
const exportaciones = async () => (await v.estado()).exportaciones;
const terminada = (n, limite = 40000) =>
  hasta(async () => {
    const e = (await exportaciones())[n];
    if (e?.estado === "error") throw new Error(JSON.stringify(e.error));
    return e?.estado === "terminada" && e;
  }, limite, `exportación ${n + 1}`);
/** Responde al cuadro de Windows que abre `accion`. */
async function cuadro(accion, ruta) {
  const p = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(RAIZ, "app/pruebas-ventana/elegir_archivo.ps1"), "-Proceso", String(v.p.pid), "-Ruta", ruta], { stdio: "inherit" });
  await accion();
  await new Promise((r, no) => p.on("exit", (c) => (c ? no(new Error("cuadro de Windows")) : r())));
}
const orden = async () => (await v.pag.locator("[data-fila] p[title]").allTextContents()).join(" ");

try {
  const f = (n) => join(videos, n);
  ff("-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=3", "-f", "lavfi", "-i", "sine=440:d=3", "-pix_fmt", "yuv420p", f("uno.mp4"));
  ff("-f", "lavfi", "-i", "smptebars=s=480x640:r=25:d=2", "-pix_fmt", "yuv420p", f("dos.mkv"));
  ff("-f", "lavfi", "-i", "testsrc=s=640x480:r=15:d=2", "-f", "lavfi", "-i", "sine=880:d=2", "-c:v", "mpeg4", f("tres.avi"));
  ff("-f", "lavfi", "-i", "testsrc2=s=1920x1080:r=30:d=60", "-f", "lavfi", "-i", "sine=d=60", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", f("largo.mp4"));
  const antes = ["uno.mp4", "dos.mkv", "tres.avi"].map((n) => readFileSync(f(n)).toString("base64"));

  await v.abrir();
  await rol("button", "Unir y editar").click();
  await foto("vacia");
  await cuadro(() => rol("button", "Añadir videos").click(), ["uno.mp4", "dos.mkv", "tres.avi"].map((n) => `"${f(n)}"`).join(" "));
  await v.pag.locator("[data-fila]").nth(2).waitFor();
  exige(true, "el cuadro de Windows añade tres videos distintos a la vez");
  await v.pag.getByText(/Se recodifica/).waitFor();

  // Orden: botones y ratón.
  const nombres = async () => (await orden()).split(" ").sort().join(" ");
  exige((await nombres()) === "dos.mkv tres.avi uno.mp4", "la lista muestra los tres", await orden());
  while (!(await orden()).startsWith("uno")) await rol("button", "Subir uno.mp4").click();
  const asa = v.pag.locator("[title='Arrastra para cambiar el orden']");
  const de = await asa.nth(0).boundingBox(), a = await asa.nth(2).boundingBox();
  await v.pag.mouse.move(de.x + 10, de.y + 20);
  await v.pag.mouse.down();
  await v.pag.mouse.move(a.x + 10, a.y + 60, { steps: 12 });
  await foto("arrastrando");
  await v.pag.mouse.up();
  exige((await orden()).endsWith("uno.mp4"), "se arrastra con el ratón hasta el final", await orden());
  await asa.nth(2).hover();
  await v.pag.mouse.down();
  await v.pag.mouse.move(de.x + 10, de.y - 10, { steps: 12 });
  await v.pag.mouse.up();
  exige((await orden()).startsWith("uno.mp4"), "y de vuelta al principio", await orden());

  await rol("combobox", "Transición entre todos").selectOption("cruzado");
  await rol("combobox", "Transición entre el 2 y el 3").selectOption("negro");
  await rol("button", "Unir y exportar").click();
  const e = await terminada(0);
  exige(e.resultado.ancho === 1280 && Math.abs(e.resultado.duracion - 6) < 0.15 && e.resultado.diferencia_ms < 100, "un clic une los tres con transiciones", JSON.stringify(e.resultado));
  console.log("     ", JSON.stringify(e.resultado));

  // Se reproduce entero, con sonido.
  await rol("button", `Ver ${e.nombre}`).click();
  await rol("region", "Vista previa y exportación").getByRole("button", { name: "Reproducir" }).click();
  await hasta(() => v.pag.locator(`video[aria-label="Video: ${e.nombre}"]`).evaluate((x) => x.ended), 15000, "reproducción");
  const r = await v.pag.locator(`video[aria-label="Video: ${e.nombre}"]`).evaluate((x) => ({ dura: x.duration, en: x.currentTime, audio: x.webkitAudioDecodedByteCount, ancho: x.videoWidth }));
  exige(Math.abs(r.en - r.dura) < 0.1 && r.audio > 0 && r.ancho === 1280, "el resultado se reproduce completo y con sonido", JSON.stringify(r));
  await v.pag.getByRole("slider", { name: "Posición en el video" }).last().fill("2");
  exige(await hasta(() => v.pag.locator(`video[aria-label="Video: ${e.nombre}"]`).evaluate((x) => Math.abs(x.currentTime - 2) < 0.2 && !x.seeking), 5000, "salto"), "se puede saltar a cualquier punto");
  await rol("button", "Ver tres.avi").click();
  await v.pag.getByText(/Este formato no se puede ver aquí/).waitFor();
  exige(true, "un formato que la ventana no reproduce se explica");
  await rol("button", "Ver uno.mp4").click();

  // Accesibilidad y tamaños.
  await v.pag.evaluate(readFileSync(join(RAIZ, "app/node_modules/axe-core/axe.min.js"), "utf8"));
  for (const [w, h] of [[1440, 900], [720, 700]]) {
    await v.pag.setViewportSize({ width: w, height: h });
    const x = await v.pag.evaluate(async () => ({
      faltas: (await window.axe.run()).violations.map((x) => `${x.id}: ${x.nodes.map((n) => n.html.slice(0, 140)).join(" | ")}`),
      chicos: [...document.querySelectorAll("button, select, label:has(input)")].filter((b) => b.checkVisibility() && b.getBoundingClientRect().height < 43.5).map((b) => b.textContent),
      desborda: document.documentElement.scrollWidth > innerWidth,
    }));
    exige(!x.faltas.length && !x.chicos.length && !x.desborda, `a ${w} px: accesibilidad, contraste, botones de 44 px y sin desbordar`, JSON.stringify(x, null, 1));
    await foto(`lista-${w}`);
  }
  await v.pag.setViewportSize({ width: 1440, height: 900 });

  // Guardar como, con el cuadro de Windows.
  const elegido = f("mi película.webm");
  await rol("combobox", "Formato").selectOption("webm");
  await cuadro(() => rol("button", "Guardar como…").click(), elegido);
  const w = await terminada(1);
  exige(w.destino === elegido && existsSync(elegido) && w.resultado.codec === "vp9", "Guardar como usa la carpeta elegida, en WebM", JSON.stringify(w));

  // Cancelar, y cierre forzado a mitad de una exportación.
  await rol("combobox", "Formato").selectOption("h265");
  await rol("button", "Vaciar la lista").click();
  await cuadro(() => rol("button", "Añadir videos").first().click(), f("largo.mp4"));
  await rol("button", "Subir largo.mp4").waitFor();
  await rol("button", "Unir y exportar").click();
  await v.pag.getByRole("progressbar", { name: /Exportando/ }).waitFor();
  await hasta(async () => (await v.estado()).avance?.parte > 0.02, 20000, "avance");
  await foto("exportando");
  await v.pag.getByRole("button", { name: /^Cancelar video/ }).click();
  await v.pag.getByText("Cancelada", { exact: true }).waitFor();
  const carpeta = join(datos, "exportados");
  await hasta(() => readdirSync(carpeta).length === 1, 5000, "limpieza");
  exige(true, "se cancela y no queda ningún archivo a medias");
  await v.pag.getByRole("button", { name: /^Reintentar/ }).click();
  await hasta(async () => (await v.estado()).avance?.parte > 0.02, 20000, "avance tras reintentar");
  v.pedirCierre();
  await v.pag.getByText("Se está exportando un video").waitFor();
  await rol("button", "Seguir aquí").click();
  exige(true, "al cerrar mientras exporta, pregunta antes");
  const servicio = v.conexion().pid;
  await v.matar();
  await hasta(() => !vive(servicio), 20000, "fin del servicio");
  exige(readdirSync(carpeta).filter((x) => !x.endsWith(".parcial")).length === 1, "el corte no deja ningún video roto", readdirSync(carpeta).join());
  await v.abrir();
  await rol("button", "Unir y editar").click();
  await v.pag.getByText(/Quedó a medias al cerrarse/).waitFor();
  exige(readdirSync(carpeta).length === 1 && (await orden()) === "largo.mp4", "al volver, limpia lo incompleto y conserva la lista", readdirSync(carpeta).join());
  await foto("tras-corte");
  await v.pag.getByRole("button", { name: /^Reintentar/ }).click();
  const l = await terminada(2, 60000);
  exige(statSync(l.destino).size === l.resultado.bytes, "al reintentar se completa", JSON.stringify(l.resultado));

  // Un video largo generado queda unido sin hacer nada.
  await rol("button", "Crear").click();
  await v.pag.getByText("Desde texto", { exact: true }).click();
  await rol("textbox", "Qué se ve", false).fill("mar");
  await v.pag.getByText("5 s", { exact: true }).click();
  await rol("button", "Generar video").click();
  await v.pag.getByText(/^Video completo de/).waitFor({ timeout: 40000 });
  const c = (await exportaciones()).at(-1);
  exige(c.resultado.sin_recodificar && c.resultado.ia, "un video de varios clips se une solo y lleva la marca de IA", JSON.stringify(c.resultado));
  await foto("completo");
  await rol("button", "Llevar a Unir").click();
  await rol("checkbox", "Suavizar el paso", false).waitFor();
  exige((await v.pag.locator("[data-fila]").count()) === 6, "Llevar a Unir añade los cinco clips");
  await foto("clips");
  exige(JSON.stringify(antes) === JSON.stringify(["uno.mp4", "dos.mkv", "tres.avi"].map((n) => readFileSync(f(n)).toString("base64"))), "los videos originales no cambiaron ni un byte");

  v.pedirCierre();
  await hasta(() => !vive(v.p.pid), 30000, "cierre");
  const fuera = [...v.peticiones].filter((o) => !/^(http:\/\/(127\.0\.0\.1:\d+|tauri\.localhost|ipc\.localhost)|blob:.*|null)$/.test(o));
  exige(!fuera.length, "la ventana no pide nada fuera del equipo", fuera.join(", "));
  const quejas = v.consola.filter((x) => !/ERR_CONNECTION_REFUSED|WebSocket connection/.test(x));
  exige(!quejas.length, "sin errores en la consola", quejas.join("\n"));
} catch (e) {
  exige(false, "la prueba no llegó al final", e.stack);
  await foto("fallo").catch(() => {});
} finally {
  if (vive(v.p.pid)) await v.matar();
  await dormir(2500);
  for (const c of [datos, videos]) rmSync(c, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 });
}
process.exit(mal ? 1 : 0);
