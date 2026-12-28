/** Voz, subtítulos y mezcla en la aplicación de escritorio, con Piper y Whisper de verdad. Uso: node pruebas-ventana/voz.mjs [carpeta de capturas] */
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
const datos = mkdtempSync(join(tmpdir(), "videoforja voz ñ "));
const videos = mkdtempSync(join(tmpdir(), "sonidos d'ejemplo "));
const ff = (...a) => execFileSync(join(RAIZ, "motor/ffmpeg/bin/ffmpeg.exe"), ["-v", "error", "-y", ...a], { maxBuffer: 1e9 });
const v = new Ventana(datos);
const foto = async (n) => capturas && (await v.pag.screenshot({ path: join(capturas, `voz-${n}.png`) }));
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
const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const tecla = (k) => v.pag.keyboard.press(k);
const ir = (n) => v.pag.evaluate((n) => window.reproductor.ir(n), n);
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
const panel = (n) => rol("radio", n).check({ force: true });
const subs = (d) => d.clips.filter((c) => c.pista === d.pistas.find((p) => p.tipo === "subtitulos")?.id).sort((a, b) => a.inicio - b.inicio);
const exportado = (n) => hasta(async () => {
  const x = (await v.estado()).exportaciones[n];
  if (x?.estado === "error") throw new Error(JSON.stringify(x.error));
  return x?.estado === "terminada" && x;
}, 60000, "exportación");

try {
  const f = (n) => join(videos, n);
  ff("-f", "lavfi", "-i", "color=c=0x204060:s=1280x720:r=24:d=12", "-pix_fmt", "yuv420p", f("fondo.mp4"));
  ff("-f", "lavfi", "-i", "sine=40:r=48000:d=12", "-af", "volume=4", f("musica.wav")); // muy grave: se separa bien de la voz
  await v.abrir();
  await v.pag.evaluate(() => localStorage.removeItem("proyecto"));
  await rol("button", "Unir y editar").click();
  await rol("button", "Editor").click();
  await rol("button", "Proyecto nuevo").click();
  await dialogo(() => rol("button", "Importar videos, música o sonidos").click(), f("fondo.mp4"), f("musica.wav"));
  for (const n of ["fondo.mp4", "musica.wav"]) {
    await panel("Archivos");
    await rol("button", `Añadir ${n} a la línea de tiempo`).click();
  }
  proyecto = (await api("/proyectos"))[0].id;

  // Voz: se escucha y se añade en el cursor.
  await ir(72);
  await panel("Voz");
  await rol("textbox", "Texto que se dirá").fill("El faro ilumina la costa. Las olas rompen contra las rocas.");
  await rol("combobox", "Voz").selectOption("davefx");
  await rol("button", "Escuchar").click();
  await hasta(() => v.pag.evaluate(() => { const a = document.querySelector("audio"); return a && !a.paused && a.currentTime > 0.2; }), 30000, "se oye la voz");
  exige(true, "la voz se crea y se reproduce en el panel");
  await foto("panel-voz");
  await rol("button", "Añadir en el cursor").click();
  let d = await guardado();
  const pv = d.pistas.find((p) => p.voz);
  const cv = d.clips.find((c) => c.pista === pv?.id);
  exige(pv?.tipo === "sonido" && cv?.inicio === 72 && await rol("list", "Clips de Voz").count() === 1, "la voz entra en su pista, en el cursor", JSON.stringify(cv));

  // Subtítulos automáticos.
  await panel("Subtítulos");
  await rol("combobox", "Idioma").selectOption("es");
  const t0 = Date.now();
  await rol("button", "Crear subtítulos").click();
  await rol("progressbar", "Creando subtítulos").waitFor();
  await foto("escuchando");
  await rol("textbox", "Texto del subtítulo 1").waitFor({ timeout: 60000 });
  d = await guardado();
  const s = subs(d);
  const dicho = s.map((c) => c.texto.contenido).join(" ");
  console.log(`      ${((Date.now() - t0) / 1000).toFixed(1)} s:`, JSON.stringify(s.map((c) => [c.inicio, c.inicio + c.dura, c.texto.contenido])));
  exige(/ilumina la costa/i.test(dicho) && /contra las rocas/i.test(dicho) && Math.abs(s[0].inicio - 72) < 12, "Whisper escribe lo que dijo Piper, en su sitio", dicho);

  // Editar, mover todos en la imagen y cambiar el aspecto.
  await rol("textbox", "Texto del subtítulo 1").fill("El faro, ¿ilumina la costa? Sí: ñ");
  await rol("button", "ir al subtítulo 1", false).click();
  exige((await v.pag.evaluate(() => window.reproductor.cuadro)) === s[0].inicio, "el tiempo de un subtítulo lleva el cursor a él");
  await v.pag.evaluate(() => scrollTo(0, 0));
  const l = await v.pag.locator("canvas[role=img]").boundingBox();
  await arrastrar(l.x + l.width / 2, l.y + l.height * 0.88, 0, -l.height * 0.2);
  await v.pag.locator("summary", { hasText: "Aspecto de todos" }).click();
  await rol("checkbox", "Fondo").check();
  await rol("slider", "Tamaño").fill("0.07");
  d = await guardado();
  exige(subs(d).length === s.length && subs(d).every((c) => Math.abs(c.y - 0.18) < 0.03 && c.texto.fondo && c.texto.tamano === 0.07) && subs(d)[0].texto.contenido.endsWith("ñ"), "posición y aspecto cambian en todos; el texto no", JSON.stringify(subs(d)));
  await foto("subtitulos");

  // SRT: guardar, borrar, importar y deshacer.
  const srt = f("mis subtítulos.srt");
  await dialogo(() => rol("button", "Exportar SRT").click(), srt);
  await v.pag.getByText("Archivo SRT guardado.").waitFor();
  const texto = readFileSync(srt, "utf8");
  exige(/^1\r\n00:00:0\d,\d{3} --> /.test(texto) && texto.includes("¿ilumina la costa? Sí: ñ"), "se guarda un SRT", texto);
  const antes = await guardado();
  while (await rol("button", "Borrar el subtítulo 1").count()) await rol("button", "Borrar el subtítulo 1").click();
  exige(!subs(await guardado()).length, "se borran uno a uno");
  await dialogo(() => rol("button", "Importar SRT").click(), srt);
  await v.pag.getByText(/^Importados/).waitFor();
  d = await guardado();
  exige(igual(subs(d).map((c) => [c.inicio, c.dura, c.texto.contenido.replace(/\n/g, " ")]), subs(antes).map((c) => [c.inicio, c.dura, c.texto.contenido])), "al importarlo vuelven los mismos tiempos y textos", JSON.stringify(subs(d)));

  // Mezcla: la música baja con la voz, igual en la vista previa que en el archivo.
  await panel("Mezcla");
  await rol("region", "Mezcla de Música").getByRole("slider", { name: "Volumen cuando hay voz" }).fill("0.2");
  d = await guardado();
  await foto("mezcla");
  await panel("Exportar");
  await rol("button", "Exportar video").click();
  const e = await exportado(0);
  exige(e.resultado.ia, "el archivo exportado lleva la marca de IA", JSON.stringify(e.resultado));
  const grave = ff("-i", e.destino, "-af", "lowpass=f=55,lowpass=f=55,lowpass=f=55", "-ac", "1", "-ar", "2000", "-f", "f32le", "-");
  const muestras = new Float32Array(grave.buffer.slice(grave.byteOffset, grave.byteOffset + grave.length));
  const pico = (t) => { let m = 0; for (let i = Math.round((t - 0.05) * 2000); i < (t + 0.05) * 2000; i++) m = Math.max(m, Math.abs(muestras[i] ?? 0)); return m; };
  await hasta(() => v.pag.evaluate(() => Object.values(window.reproductor.medios).every((m) => m.ligera?.estado === "lista")), 20000, "copias ligeras");
  await ir(0);
  await v.pag.locator("[data-linea]").focus();
  await tecla("Space");
  const previa = await v.pag.evaluate(async () => {
    const r = window.reproductor, t0 = performance.now(), x = [];
    const c = r.doc.clips.find((k) => r.doc.pistas.find((p) => p.id === k.pista).tipo === "musica");
    while (r.reloj < 11 && performance.now() - t0 < 20000) {
      await new Promise((s) => requestAnimationFrame(s));
      const g = r.piezas.get(c.id)?.volumen;
      if (g) x.push([r.reloj, g.gain.value]);
    }
    return x;
  });
  await tecla("Space");
  const base = pico(1.5);
  const filas = [];
  for (let t = 1; t < 10.8; t += 0.1) {
    const cerca = previa.reduce((m, x) => (Math.abs(x[0] - t) < Math.abs(m[0] - t) ? x : m));
    if (Math.abs(cerca[0] - t) < 0.03) filas.push([t, cerca[1], pico(t) / base]);
  }
  const peor = filas.reduce((m, x) => (Math.abs(x[1] - x[2]) > Math.abs(m[1] - m[2]) ? x : m));
  exige(filas.length > 80 && filas.some((x) => x[1] < 0.21) && filas.some((x) => x[1] > 0.99) && Math.abs(peor[1] - peor[2]) < 0.15, "la música baja al 20 % con la voz, igual en la vista previa y al exportar", JSON.stringify(peor));
  console.log("      instantes comparados:", filas.length, "peor (segundo, vista previa, archivo):", peor.map((x) => x.toFixed(2)).join(", "));

  // Accesibilidad y tamaños.
  await v.pag.evaluate(readFileSync(join(RAIZ, "app/node_modules/axe-core/axe.min.js"), "utf8"));
  for (const [w, h] of [[1440, 900], [720, 700]]) {
    await v.pag.setViewportSize({ width: w, height: h });
    for (const p of ["Subtítulos", "Voz", "Mezcla", "Modelos"]) {
      if (p === "Modelos") await rol("button", p).click();
      else await panel(p);
      const x = await v.pag.evaluate(async () => ({
        faltas: (await window.axe.run()).violations.map((x) => `${x.id}: ${x.nodes.map((n) => n.html.slice(0, 160)).join(" | ")}`),
        chicos: [...document.querySelectorAll("button:not([data-clip]), select, textarea, input:not([type=checkbox]):not([type=radio]), summary, label:has(input[type=checkbox])")].filter((b) => b.checkVisibility() && b.getBoundingClientRect().height < 43.5).map((b) => b.outerHTML.slice(0, 120)),
        desborda: document.documentElement.scrollWidth > innerWidth,
      }));
      exige(!x.faltas.length && !x.chicos.length && !x.desborda, `a ${w} px, ${p}: accesibilidad, contraste, botones de 44 px y sin desbordar`, JSON.stringify(x, null, 1));
      await foto(`${w}-${p}`);
    }
    await rol("button", "Unir y editar").click();
  }
  await v.pag.setViewportSize({ width: 1440, height: 900 });

  // Corte mientras se escucha: el proyecto sigue intacto y se puede repetir.
  await panel("Subtítulos");
  await rol("combobox", "Idioma").selectOption("en"); // otro idioma: no vale lo ya guardado
  await rol("button", "Crear subtítulos").click();
  await rol("progressbar", "Creando subtítulos").waitFor();
  const doc = await guardado();
  const servicio = v.conexion().pid;
  await v.matar();
  await hasta(() => !vive(servicio), 20000, "fin del servicio");
  await v.abrir();
  await rol("button", "Unir y editar").click();
  await rol("button", "Editor").click();
  await clip(0).waitFor();
  exige(igual((await api(`/proyectos/${proyecto}`)).doc, doc), "tras un cierre forzado al crear subtítulos, el proyecto vuelve igual");
  await panel("Subtítulos");
  await rol("combobox", "Idioma").selectOption("es");
  const t1 = Date.now();
  await rol("button", "Crear subtítulos").click();
  await hasta(async () => subs(await guardado())[0]?.texto.contenido === s[0].texto.contenido, 20000, "subtítulos guardados");
  exige(Date.now() - t1 < 4000, "lo ya escuchado se recupera sin repetirlo", `${Date.now() - t1} ms`);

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
