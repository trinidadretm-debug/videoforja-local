/** La aplicación de escritorio completa con el motor de prueba. Uso: node pruebas-ventana/app.mjs [carpeta de capturas] */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RAIZ, Ventana, dormir, hasta, vive } from "./ventana.mjs";

const capturas = process.argv[2];
let mal = 0;
const exige = (ok, texto, extra = "") => {
  mal += !ok;
  console.log(ok ? "BIEN" : "MAL ", texto, ok ? "" : extra);
};
const datos = mkdtempSync(join(tmpdir(), "videoforja ñ "));
writeFileSync(join(datos, "sin-instalar"), "");
const videos = mkdtempSync(join(tmpdir(), "videos ñ "));
const v = new Ventana(datos);
const foto = async (n) => capturas && (await v.pag.screenshot({ path: join(capturas, `${n}.png`), fullPage: true }));
const axe = readFileSync(join(RAIZ, "app/node_modules/axe-core/axe.min.js"), "utf8");

async function revisar(nombre) {
  await v.pag.evaluate(axe);
  for (const [w, h] of [[1440, 900], [720, 700]]) {
    await v.pag.setViewportSize({ width: w, height: h });
    const r = await v.pag.evaluate(async () => {
      const faltas = (await window.axe.run()).violations.map((x) => `${x.id}: ${x.nodes.map((n) => n.html.slice(0, 120)).join(" | ")}`);
      const chicos = [...document.querySelectorAll("button, select, summary, label:has(input[type=radio])")]
        .filter((b) => b.checkVisibility() && b.getBoundingClientRect().height < 43.5 && !b.closest("p"))
        .map((b) => b.textContent);
      return { faltas, chicos, desborda: document.documentElement.scrollWidth > innerWidth };
    });
    exige(!r.faltas.length, `${nombre} a ${w} px: accesibilidad y contraste`, r.faltas.join("\n"));
    exige(!r.chicos.length, `${nombre} a ${w} px: botones de 44 px`, r.chicos.join(", "));
    exige(!r.desborda, `${nombre} a ${w} px: sin desplazamiento horizontal`);
    await foto(`${nombre}-${w}`);
  }
  await v.pag.setViewportSize({ width: 1440, height: 900 });
}
const rol = (r, name, exact = false) => v.pag.getByRole(r, { name, exact });
const ultimo = async () => (await v.estado()).trabajos.at(-1);

try {
  await v.abrir();
  exige(await rol("button", "Ir a Modelos").waitFor({ timeout: 5000 }).then(() => true, () => false), "sin modelo instalado, Crear lo explica");
  await rol("button", "Ir a Modelos").click();
  const mios = join(datos, "mis modelos ñ");
  mkdirSync(join(mios, "otra"), { recursive: true });
  writeFileSync(join(mios, "otra", "con otro nombre.dat"), "2".repeat(1500000));
  writeFileSync(join(mios, "tres.bin"), "otra versión");
  await rol("button", "Ya los tengo descargados").first().click();
  await v.pag.getByLabel(/He leído los límites/).check();
  const cuadro = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(RAIZ, "app/pruebas-ventana/elegir_archivo.ps1"), "-Proceso", String(v.p.pid), "-Ruta", mios], { stdio: "inherit" });
  await rol("button", "Elegir carpeta").click();
  await v.pag.getByText("Se reconoció 1 archivo").waitFor({ timeout: 25000 });
  exige(cuadro.exitCode === 0 && existsSync(join(datos, "raiz/modelos/dos.bin")), "aprovecha un modelo elegido en el cuadro de Windows");
  exige(await v.pag.getByText(/otra versión y no sirven: tres.bin/).isVisible(), "avisa de los que son otra versión");
  await revisar("modelos-reconocidos");
  await rol("button", "Instalar", true).first().click();
  exige(await rol("button", "Descargar e instalar").isDisabled(), "no instala sin aceptar las licencias");
  await v.pag.getByLabel(/He leído los límites/).check();
  await rol("button", "Descargar e instalar").click();
  await rol("progressbar", "Descarga").waitFor();
  await v.pag.getByText("Instalación completa").waitFor({ timeout: 15000 });
  await rol("button", "Medir Rápida, 1:1").click();
  await rol("cell", /1 medición/).waitFor({ timeout: 20000 });
  exige(true, "instala con avance y mide el equipo");
  await revisar("modelos");
  await rol("button", "Crear", true).click();

  const otro = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(RAIZ, "app/pruebas-ventana/elegir_archivo.ps1"), "-Proceso", String(v.p.pid), "-Ruta", videos], { stdio: "inherit" });
  await rol("button", "Cambiar carpeta").click();
  await rol("button", "Usar la de VideoForja").waitFor({ timeout: 25000 });
  exige(otro.exitCode === 0 && (await v.estado()).carpeta.elegida, "elige dónde guardar los videos en el cuadro de Windows");

  await rol("textbox", "Qué se ve").fill("un mar lento");
  await v.pag.getByText("5 s", { exact: true }).click();
  await rol("textbox", "Qué se ve").press("Control+Enter");
  const id = await hasta(async () => ((x) => x.ve === "un mar lento" && x.id)(await ultimo()), 10000, "trabajo creado");
  await v.pag.getByText(/Clip 2 de 5\. Generando, paso/).waitFor({ timeout: 20000 });
  exige(true, "Ctrl + Entrar genera y el avance se ve en vivo");
  await foto("generando");

  // Cierre a la fuerza de toda la aplicación.
  const hecho = (await v.estado()).trabajos.find((t) => t.id === id).clips[0].resultado;
  const clip = hecho.archivo; // completa: está en la carpeta elegida
  exige(clip.startsWith(videos), "los clips van a la carpeta elegida", clip);
  const antes = statSync(clip).mtimeMs;
  const servicio = v.conexion().pid;
  await v.matar();
  await hasta(() => !vive(servicio), 20000, "fin del servicio");
  exige(true, "al cerrar la app a la fuerza, el servicio también termina");
  await v.abrir();
  await v.pag.getByText("Quedó un video sin terminar").waitFor();
  exige((await rol("textbox", "Qué se ve").inputValue()) === "un mar lento", "conserva lo escrito");
  await foto("recuperacion");
  await rol("button", "Continuar", true).click();
  await v.pag.getByText(/Clip \d de 5\. Generando/).waitFor();
  exige(statSync(clip).mtimeMs === antes, "continúa sin repetir el clip terminado");

  // Muere solo el servicio.
  process.kill(v.conexion().pid);
  await v.pag.getByText("Quedó un video sin terminar").waitFor({ timeout: 30000 });
  exige(true, "si muere el servicio, la app lo reabre sola y ofrece continuar");
  await rol("button", "Continuar", true).click();
  await hasta(async () => (await v.estado()).trabajos.find((t) => t.id === id).estado === "terminado", 40000, "video terminado");

  // Reproducción de los cinco clips seguidos.
  exige(await rol("button", "En pantalla: un mar lento").isVisible(), "el video más reciente queda en pantalla");
  await v.pag.locator("video").evaluate(async (x) => {
    window.vistos = new Set();
    while (x.readyState < 2) await new Promise((r) => setTimeout(r, 50));
    x.addEventListener("playing", () => window.vistos.add(x.src));
  });
  await rol("button", "Reproducir").click();
  await rol("button", "Pausar").waitFor();
  await rol("button", "Reproducir").waitFor({ timeout: 20000 });
  const r = await v.pag.locator("video").evaluate((x) => ({ n: window.vistos.size, audio: x.webkitAudioDecodedByteCount, fin: x.ended }));
  exige(r.n === 5 && r.audio > 0 && r.fin, "reproduce los cinco clips seguidos y con sonido", JSON.stringify(r));
  await rol("button", "Clip 3", true).click();
  await rol("button", "Regenerar este clip").click();
  await rol("dialog").waitFor();
  await foto("regenerar");
  await rol("button", "Solo este clip").click();
  await hasta(async () => ((t) => t.estado === "terminado" && t.clips[2].version === 2 && t.clips[3].version === 1)((await v.estado()).trabajos.find((t) => t.id === id)), 20000, "clip regenerado");
  exige(true, "regenera solo el clip elegido");
  await revisar("crear");

  // Teclado: se llega a todo con Tab y el foco se ve.
  await v.pag.evaluate(() => document.activeElement.blur());
  const foco = new Set();
  for (let k = 0; k < 45; k++) {
    await v.pag.keyboard.press("Tab");
    foco.add(await v.pag.evaluate(() => {
      const a = document.activeElement, e = a.classList.contains("sr-only") ? a.closest("label") : a;
      return `${getComputedStyle(e).outlineStyle !== "none" ? "" : "SIN FOCO "}${a.getAttribute("aria-label") ?? a.textContent ?? ""}|${a.tagName}`;
    }));
  }
  const nombres = [...foco].join("\n");
  exige(["Modelos|", "Generar video|", "Reproducir|", "Posición en el video|", "Regenerar este clip|", "Quitar de la lista"].every((x) => nombres.includes(x)), "se recorre con el teclado", nombres);
  exige(![...foco].some((x) => x.startsWith("SIN FOCO ") && !x.endsWith("|BODY")), "el foco siempre se ve", nombres);

  // Cerrar la ventana mientras genera.
  await rol("textbox", "Qué se ve").fill("otro lento");
  await rol("button", "Generar video").click();
  await v.pag.getByText(/Clip \d de 5\. Generando/).waitFor();
  v.pedirCierre();
  await v.pag.getByText("Se está generando un video").waitFor();
  await foto("cerrar");
  await rol("button", "Seguir aquí").click();
  await dormir(300);
  exige(vive(v.p.pid), "al cerrar mientras genera, pregunta antes");
  v.pedirCierre();
  await rol("button", "Cerrar de todos modos").click().catch(() => {});
  await hasta(() => !vive(v.p.pid), 30000, "cierre");
  exige(v.conexion() === null, "el cierre normal apaga el servicio en orden");

  const fuera = [...v.peticiones].filter((o) => !/^(http:\/\/(127\.0\.0\.1:\d+|tauri\.localhost|ipc\.localhost)|blob:.*|null)$/.test(o));
  exige(!fuera.length, "la ventana no pide nada fuera del equipo", fuera.join(", "));
  const quejas = v.consola.filter((c) => !/ERR_CONNECTION_REFUSED|WebSocket connection/.test(c));
  exige(!quejas.length, "sin errores en la consola", quejas.join("\n"));
} catch (e) {
  exige(false, "la prueba no llegó al final", e.stack);
  await foto("fallo").catch(() => {});
} finally {
  if (vive(v.p.pid)) await v.matar();
  await dormir(2500);
  rmSync(datos, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  rmSync(videos, { recursive: true, force: true });
}
process.exit(mal ? 1 : 0);
