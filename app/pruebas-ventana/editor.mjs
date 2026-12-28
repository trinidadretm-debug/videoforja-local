/** El editor en la aplicación de escritorio. Uso: node pruebas-ventana/editor.mjs [carpeta de capturas] */
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RAIZ, Ventana, dormir, hasta, vive } from "./ventana.mjs";

const capturas = process.argv[2];
let mal = 0;
const exige = (ok, texto, extra = "") => {
  mal += !ok;
  console.log(ok ? "BIEN" : "MAL ", texto, ok ? "" : extra);
};
const datos = mkdtempSync(join(tmpdir(), "videoforja editor ñ "));
const videos = mkdtempSync(join(tmpdir(), "vídeos d'ejemplo "));
const ff = (...a) => execFileSync(join(RAIZ, "motor/ffmpeg/bin/ffmpeg.exe"), ["-v", "error", "-y", ...a], { maxBuffer: 1e9 });
const v = new Ventana(datos);
const foto = async (n) => capturas && (await v.pag.screenshot({ path: join(capturas, `editor-${n}.png`) }));
const rol = (r, name, exact = true) => v.pag.getByRole(r, { name, exact });
const api = async (ruta) => {
  const c = v.conexion();
  return (await fetch(`http://127.0.0.1:${c.puerto}/api${ruta}`, { headers: { Authorization: `Bearer ${c.token}` } })).json();
};
let proyecto = 1;
const guardado = async () => {
  await dormir(60);
  await v.pag.getByText("Guardado", { exact: true }).waitFor();
  return (await api(`/proyectos/${proyecto}`)).doc;
};
const ver = (d, pista) => d.clips.filter((c) => pista === undefined || c.pista === pista).sort((a, b) => a.pista - b.pista || a.inicio - b.inicio).map((c) => [c.inicio, c.inicio + c.dura]);
const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const tecla = (k) => v.pag.keyboard.press(k);
const ir = (n) => v.pag.evaluate((n) => window.reproductor.ir(n), n);
const cuadro = () => v.pag.evaluate(() => window.reproductor.cuadro);
const asentado = () => hasta(() => v.pag.evaluate(() => window.reproductor.asentado), 10000, "fotograma de la vista previa");
const clip = (i) => v.pag.locator("[data-clip]").nth(i);
async function dialogo(accion, ...rutas) {
  const p = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(RAIZ, "app/pruebas-ventana/elegir_archivo.ps1"), "-Proceso", String(v.p.pid), "-Ruta", rutas.map((r) => `"${r}"`).join(" ")], { stdio: "inherit" });
  await accion();
  await new Promise((r, no) => p.on("exit", (c) => (c ? no(new Error("cuadro de Windows")) : r())));
}
async function arrastrar(x, y, dx, dy, soltar = true) {
  await v.pag.mouse.move(x, y);
  await v.pag.mouse.down();
  await v.pag.mouse.move(x + dx, y + dy, { steps: 8 });
  if (soltar) await v.pag.mouse.up();
}
/** Diferencia media por píxel (0 a 255) entre la vista previa y el mismo fotograma del archivo exportado. */
async function comparar(archivo, n) {
  await ir(n);
  await asentado();
  await dormir(80);
  const { png, w, h } = await v.pag.evaluate(() => {
    const l = document.querySelector("canvas[role=img]");
    return { png: l.toDataURL("image/png").split(",")[1], w: l.width, h: l.height };
  });
  const f = join(videos, "vista.png");
  writeFileSync(f, Buffer.from(png, "base64"));
  const bruto = ["-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"];
  const a = ff("-i", f, "-vf", "scale=320:180:flags=area", ...bruto);
  const b = ff("-i", archivo, "-vf", `select=eq(n\\,${n}),scale=${w}:${h},scale=320:180:flags=area`, "-fps_mode", "passthrough", ...bruto);
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / a.length;
}

try {
  const f = (n) => join(videos, n);
  ff("-f", "lavfi", "-i", "testsrc2=s=1280x720:r=24:d=4", "-f", "lavfi", "-i", "sine=440:d=4", "-pix_fmt", "yuv420p", f("uno.mp4"));
  ff("-f", "lavfi", "-i", "smptebars=s=640x480:r=30:d=3", "-f", "lavfi", "-i", "sine=880:d=3", "-c:v", "mpeg4", "-q:v", "2", "-c:a", "pcm_s16le", f("dos.avi"));
  ff("-f", "lavfi", "-i", "sine=220:d=12", f("musica.mp3"));
  const originales = ["uno.mp4", "dos.avi", "musica.mp3"];
  const antes = originales.map((n) => readFileSync(f(n)).toString("base64"));

  await v.abrir();
  await v.pag.evaluate(() => localStorage.removeItem("proyecto")); // el de otra prueba
  await rol("button", "Unir y editar").click();
  await rol("button", "Editor").click();
  await rol("button", "Proyecto nuevo").click();
  await dialogo(() => rol("button", "Importar videos, música o sonidos").click(), ...originales.map(f));
  for (const n of ["uno.mp4", "dos.avi", "musica.mp3"]) await rol("button", `Añadir ${n} a la línea de tiempo`).waitFor();
  proyecto = (await api("/proyectos"))[0].id;
  for (const n of ["uno.mp4", "dos.avi", "musica.mp3"]) {
    await rol("radio", "Archivos").check({ force: true });
    await rol("button", `Añadir ${n} a la línea de tiempo`).click();
  }
  let d = await guardado();
  exige(igual(ver(d, 2), [[0, 96], [96, 168]]) && igual(ver(d, 4), [[0, 288]]), "se importan videos y música con el cuadro de Windows y se añaden", JSON.stringify(ver(d)));
  await hasta(async () => (await api("/estado"), v.pag.evaluate(() => window.reproductor.medios && Object.values(window.reproductor.medios).every((m) => m.ligera?.estado === "lista"))), 20000, "copias ligeras");
  await foto("montaje");

  // Teclado: dividir, deshacer, rehacer, borrar y juntar.
  await clip(0).click(); // con un clip elegido se divide ese
  await v.pag.locator("[data-linea]").focus();
  await ir(36);
  await tecla("s");
  d = await guardado();
  exige(igual(ver(d, 2), [[0, 36], [36, 96], [96, 168]]), "S divide en el cursor", JSON.stringify(ver(d, 2)));
  await tecla("Shift+Delete");
  exige(igual(ver(await guardado(), 2), [[0, 36], [36, 108]]), "Mayús + Supr borra y cierra el hueco");
  await tecla("Control+z");
  await tecla("Control+z");
  exige(igual(ver(await guardado(), 2), [[0, 96], [96, 168]]), "Ctrl + Z deshace paso a paso");
  await tecla("Control+y");
  exige(igual(ver(await guardado(), 2), [[0, 36], [36, 96], [96, 168]]), "Ctrl + Y rehace");
  await tecla("Control+z");
  await ir(10);
  await tecla("ArrowRight");
  await tecla("Shift+ArrowRight");
  exige((await cuadro()) === 35, "las flechas avanzan un fotograma y un segundo", await cuadro());

  // Ratón: borde, mover con imán, cancelar con Esc.
  await rol("button", "Ver todo").click();
  const px = (await clip(0).boundingBox()).width / 96;
  let c = await clip(0).boundingBox();
  await ir(48);
  await arrastrar(c.x + c.width - 5, c.y + 30, -46 * px, 0);
  d = await guardado();
  exige(igual(ver(d, 2), [[0, 48], [96, 168]]), "se recorta arrastrando el borde y el imán lo pega al cursor", JSON.stringify(ver(d, 2)));
  c = await clip(1).boundingBox();
  await arrastrar(c.x + c.width / 2, c.y + 30, -46 * px, 0, false);
  await foto("arrastrando");
  await tecla("Escape");
  await v.pag.mouse.up();
  exige(igual(ver(await guardado(), 2), [[0, 48], [96, 168]]), "Esc cancela lo que se arrastra");
  await arrastrar(c.x + c.width / 2, c.y + 30, -46 * px, 0);
  exige(igual(ver(await guardado(), 2), [[0, 48], [48, 120]]), "se mueve con el ratón y queda pegado al anterior", JSON.stringify(ver(await guardado(), 2)));

  // Ajustes: transición, color, giro, velocidad, volumen y texto.
  await clip(1).click();
  await rol("combobox", "Transición con el clip anterior").selectOption("cruzado");
  for (const g of ["Posición y tamaño", "Color"]) await v.pag.locator("summary", { hasText: g }).click();
  await rol("slider", "Brillo").fill("1.3");
  await rol("slider", "Saturación").fill("0.5");
  await rol("slider", "Giro").fill("12");
  await rol("slider", "Escala").fill("0.7");
  await rol("slider", "Volumen").fill("0.4");
  await ir(60);
  await rol("button", "Añadir texto").click();
  await rol("textbox", "Texto").fill("Olas al amanecer: ñ, á, ¿qué?");
  await rol("combobox", "Letra").selectOption("Georgia");
  // Sobre la imagen: el texto se arrastra.
  await v.pag.evaluate(() => scrollTo(0, 0));
  const l = await v.pag.locator("canvas[role=img]").boundingBox();
  await arrastrar(l.x + l.width / 2, l.y + l.height * 0.8, -l.width * 0.05, -l.height * 0.2);
  d = await guardado();
  const t = d.clips.find((x) => x.texto);
  const b = d.clips.find((x) => x.transicion === "cruzado");
  exige(Math.abs(t.y - 0.1) < 0.02 && Math.abs(t.x + 0.05) < 0.02, "el texto se mueve arrastrándolo en la imagen", JSON.stringify(t));
  exige(b && b.brillo === 1.3 && b.giro === 12 && b.escala === 0.7 && b.volumen === 0.4 && b.inicio === 36, "los ajustes del clip quedan guardados", JSON.stringify(b));
  await clip(1).click(); // primer clip de video: el texto va antes en la lista
  await rol("button", "Separar el sonido").click();
  d = await guardado();
  exige(d.clips.filter((x) => x.pista === 3).length === 1, "el sonido se separa a su pista");
  await foto("ajustes");

  // Exportar y comparar con la vista previa.
  await rol("radio", "Exportar").check({ force: true });
  await rol("button", "Exportar video").click();
  const e = await hasta(async () => {
    const x = (await v.estado()).exportaciones[0];
    if (x?.estado === "error") throw new Error(JSON.stringify(x.error));
    return x?.estado === "terminada" && x;
  }, 60000, "exportación");
  exige(e.resultado.ancho === 1280 && Math.abs(e.resultado.duracion - 12) < 0.1 && e.resultado.diferencia_ms < 100, "la línea de tiempo se exporta", JSON.stringify(e.resultado));
  await foto("exportado");
  const dif = {};
  for (const n of [0, 20, 40, 45, 70, 100, 107]) dif[n] = Number((await comparar(e.destino, n)).toFixed(2));
  exige(Object.values(dif).every((x) => x < 4), "la vista previa se ve igual que el video exportado", JSON.stringify(dif));
  console.log("      diferencia media por fotograma, de 255:", JSON.stringify(dif));

  // Reproducir: a su ritmo y sin que ningún archivo se separe del reloj.
  await ir(0);
  await v.pag.locator("[data-linea]").focus();
  await tecla("Space");
  const m = await v.pag.evaluate(async () => {
    const r = window.reproductor, t0 = performance.now(), c0 = r.reloj, malos = [];
    while (r.reloj < 4 && performance.now() - t0 < 9000) {
      await new Promise((s) => requestAnimationFrame(s));
      for (const c of r.doc.clips) {
        const el = r.piezas.get(c.id)?.el;
        if (el && !el.paused && !el.seeking && c.inicio / 24 + 0.3 < r.reloj && r.reloj < (c.inicio + c.dura) / 24) malos.push(Math.abs(el.currentTime - r.posicion(c, r.reloj)));
      }
    }
    return { real: (performance.now() - t0) / 1000, montaje: r.reloj - c0, peor: Math.max(...malos), sonando: r.sonando };
  });
  await tecla("Space");
  exige(m.real / m.montaje < 1.25 && m.peor < 0.12, "la vista previa va a su ritmo y sincronizada", JSON.stringify(m));
  console.log("     ", JSON.stringify(m));
  exige(!(await v.pag.evaluate(() => window.reproductor.sonando)), "Espacio reproduce y pausa");

  // Accesibilidad y tamaños.
  await v.pag.evaluate(readFileSync(join(RAIZ, "app/node_modules/axe-core/axe.min.js"), "utf8"));
  for (const [w, h] of [[1440, 900], [720, 700]]) {
    await v.pag.setViewportSize({ width: w, height: h });
    for (const p of ["Archivos", "Ajustes", "Exportar"]) {
      await rol("radio", p).check({ force: true });
      if (p === "Ajustes") await clip(1).click();
      const x = await v.pag.evaluate(async () => ({
        faltas: (await window.axe.run()).violations.map((x) => `${x.id}: ${x.nodes.map((n) => n.html.slice(0, 160)).join(" | ")}`),
        chicos: [...document.querySelectorAll("button:not([data-clip]), select, input:not([type=checkbox]):not([type=radio]), summary, label:has(input[type=checkbox])")].filter((b) => b.checkVisibility() && b.getBoundingClientRect().height < 43.5).map((b) => b.outerHTML.slice(0, 120)),
        desborda: document.documentElement.scrollWidth > innerWidth,
      }));
      exige(!x.faltas.length && !x.chicos.length && !x.desborda, `a ${w} px, ${p}: accesibilidad, contraste, botones de 44 px y sin desbordar`, JSON.stringify(x, null, 1));
    }
    await foto(`${w}`);
  }
  await v.pag.setViewportSize({ width: 1440, height: 900 });

  // Cierre forzado justo después de editar.
  await clip(1).click();
  await tecla("Control+d");
  const doc = await guardado();
  const servicio = v.conexion().pid;
  await v.matar();
  await hasta(() => !vive(servicio), 20000, "fin del servicio");
  renameSync(f("dos.avi"), f("movido.avi"));
  await v.abrir();
  await rol("button", "Unir y editar").click();
  await rol("button", "Editor").click();
  await clip(0).waitFor();
  exige(igual((await api(`/proyectos/${proyecto}`)).doc, doc) && (await v.pag.locator("[data-clip]").count()) === doc.clips.length, "tras el cierre forzado, el proyecto vuelve con el último cambio");

  // Archivo movido: se avisa y se localiza sin perder las ediciones.
  await rol("radio", "Archivos").check({ force: true });
  await v.pag.getByText("El archivo cambió o ya no está.").waitFor();
  await rol("radio", "Exportar").check({ force: true });
  exige(await rol("button", "Exportar video").isDisabled(), "si falta un original, se avisa y no exporta");
  await rol("radio", "Archivos").check({ force: true });
  await dialogo(() => rol("button", "Localizar dos.avi").click(), f("movido.avi"));
  await rol("button", "Añadir movido.avi a la línea de tiempo").waitFor();
  d = await guardado();
  exige(d.clips.find((x) => x.giro === 12)?.brillo === 1.3 && !(await v.pag.getByText("El archivo cambió o ya no está.").count()), "al localizarlo conserva las ediciones");

  // Versiones: se vuelve a la primera y eso también se deshace.
  const conTodo = await guardado();
  await rol("button", "Versiones").click();
  await v.pag.getByRole("button", { name: /^Volver a la versión/ }).last().click();
  exige((await guardado()).clips.length < conTodo.clips.length, "se recupera una versión anterior");
  await v.pag.locator("[data-linea]").focus();
  await tecla("Control+z");
  exige(igual(await guardado(), conTodo), "y se puede deshacer");

  // Desde Unir y desde Crear.
  await rol("button", "Unir").click();
  await dialogo(() => rol("button", "Añadir videos").click(), f("uno.mp4"), f("movido.avi"));
  await v.pag.locator("[data-fila]").nth(1).waitFor();
  await v.pag.getByRole("combobox", { name: /^Transición/ }).last().selectOption("negro");
  await rol("button", "Abrir en el editor").click();
  await clip(1).waitFor();
  proyecto = (await api("/proyectos"))[0].id;
  d = await guardado();
  exige(d.clips.length === 2 && d.clips.some((x) => x.transicion === "negro"), "Unir abre su lista en el editor, con la transición", JSON.stringify(ver(d)));
  await rol("button", "Crear").click();
  await v.pag.getByText("Desde texto", { exact: true }).click();
  await rol("textbox", "Qué se ve", false).fill("mar en calma");
  await rol("button", "Generar video").click();
  await v.pag.getByRole("button", { name: "Abrir en el editor", exact: true }).click({ timeout: 40000 });
  await rol("textbox", "Nombre del proyecto").and(v.pag.locator("[value='mar en calma']")).waitFor();
  proyecto = (await api("/proyectos"))[0].id;
  d = await guardado();
  exige(d.clips.length >= 1 && d.fps === "24", "Crear abre el video generado en el editor", JSON.stringify(ver(d)));
  await rol("button", "Proyectos").click();
  exige(await hasta(async () => (await v.pag.getByRole("button", { name: /^Abrir (?!el manual)/ }).count()) === 3, 5000, "lista"), "la lista muestra los tres proyectos");
  await foto("proyectos");

  renameSync(f("movido.avi"), f("dos.avi"));
  exige(igual(antes, originales.map((n) => readFileSync(f(n)).toString("base64"))), "los archivos originales no cambiaron ni un byte");
  await hasta(async () => (await v.estado()).trabajos.every((t) => t.estado === "terminado") && (await v.estado()).exportaciones.every((x) => x.estado === "terminada"), 40000, "fin de la cola");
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
  if (v.p && vive(v.p.pid)) await v.matar();
  await dormir(2500);
  for (const c of [datos, videos]) rmSync(c, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 });
}
process.exit(mal ? 1 : 0);
