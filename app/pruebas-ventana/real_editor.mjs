/** Edita en la aplicación clips que ya generó el modelo; mide el sonido, un proyecto de 300 clips y la caída del servicio.
 *  Uso: node pruebas-ventana/real_editor.mjs <COPIA de una carpeta de datos> [capturas] */
import { join, resolve } from "node:path";
import { Ventana, dormir, hasta, vive } from "./ventana.mjs";

const [carpeta, capturas] = process.argv.slice(2).map((x) => resolve(x));
if (!carpeta) throw new Error("Indica una copia de una carpeta de datos con clips generados.");
const v = new Ventana(carpeta);
let mal = 0;
const exige = (ok, texto, extra) => {
  mal += !ok;
  console.log(ok ? "BIEN" : "MAL ", texto, extra === undefined ? "" : JSON.stringify(extra));
};
const rol = (r, name, exact = true) => v.pag.getByRole(r, { name, exact });
const foto = async (n) => capturas && (await v.pag.screenshot({ path: join(capturas, `real-editor-${n}.png`) }));
const api = async (ruta, cuerpo) => {
  const c = v.conexion();
  const r = await fetch(`http://127.0.0.1:${c.puerto}/api${ruta}`, { method: cuerpo ? "POST" : "GET", body: cuerpo && JSON.stringify(cuerpo), headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" } });
  if (!r.ok) throw new Error(await r.text());
  return r.json();
};
const listas = () => hasta(() => v.pag.evaluate(() => ((m) => m.length && m.every((x) => x.ligera?.estado === "lista"))(Object.values(window.reproductor.medios))), 30000, "copias ligeras");
const asentado = () => hasta(() => v.pag.evaluate(() => window.reproductor.asentado), 10000, "fotograma");
/** Reproduce unos segundos y mide el sonido que sale y los fotogramas dibujados por segundo. */
const tocar = (segundos) => v.pag.evaluate(async (s) => {
  const r = window.reproductor;
  r.reproducir();
  const a = r.audio.createAnalyser();
  r.salida.connect(a);
  const datos = new Float32Array(a.fftSize);
  const t0 = performance.now(), desde = r.reloj;
  let pico = 0, cuadros = 0, lento = 0, ultimo = t0;
  while (performance.now() - t0 < s * 1000) {
    await new Promise((x) => requestAnimationFrame(x));
    const t = performance.now();
    lento = Math.max(lento, t - ultimo);
    ultimo = t;
    cuadros++;
    a.getFloatTimeDomainData(datos);
    for (const x of datos) pico = Math.max(pico, Math.abs(x));
  }
  const avance = r.reloj - desde;
  r.pausar();
  return { pico: Number(pico.toFixed(3)), avance: Number(avance.toFixed(2)), fps: Math.round(cuadros / s), peor_ms: Math.round(lento) };
}, segundos);

try {
  await v.abrir();
  const t = (await v.estado()).trabajos.filter((x) => x.clips.some((c) => c.resultado));
  console.log("clips generados:", t.flatMap((x) => x.clips.filter((c) => c.resultado)).length, "motor:", t[0].motor);
  await v.pag.getByRole("button", { name: `Ver: ${t[0].ve}`, exact: true }).first().click();
  await rol("button", "Abrir en el editor").click();
  await rol("region", "Línea de tiempo").waitFor();
  await rol("radio", "Archivos").check({ force: true });
  for (const x of t.slice(1)) await rol("button", `Añadir el video generado: ${x.ve}`).first().click();
  await listas();
  const p = (await api("/proyectos"))[0].id;
  await rol("button", "Ver todo").click();
  if ((await v.pag.locator("[data-clip]").count()) > 1) {
    await v.pag.locator("[data-clip]").nth(1).click();
    await rol("combobox", "Transición con el clip anterior").selectOption("cruzado");
  }
  await v.pag.evaluate(() => window.reproductor.ir(20));
  await rol("button", "Añadir texto").click();
  await rol("textbox", "Texto").fill("Hecho en casa");
  await asentado();
  await foto("montaje");
  await v.pag.evaluate(() => window.reproductor.ir(0));
  let m = await tocar(3);
  exige(m.pico > 0.005 && m.avance > 2.5, "la vista previa de clips reales suena y va a su ritmo", m);
  await rol("radio", "Exportar").check({ force: true });
  await rol("button", "Exportar video").click();
  const e = await hasta(async () => ((x) => x && ["terminada", "error"].includes(x.estado) && x)((await v.estado()).exportaciones.at(-1)), 60000, "exportación");
  exige(e.estado === "terminada" && e.resultado.ia && e.resultado.diferencia_ms < 100, "se exportan, con la marca de IA", e.resultado ?? e.error);

  // El servicio se cae con el editor abierto: se vuelve a abrir solo y la vista previa sigue.
  const pid = v.conexion().pid;
  process.kill(pid);
  await hasta(() => v.conexion()?.pid !== pid && v.conexion(), 40000, "servicio nuevo");
  await hasta(() => v.pag.evaluate(() => [...window.reproductor.piezas.values()].length && Object.values(window.reproductor.medios).every((x) => x.ligera?.estado === "lista")).catch(() => false), 40000, "medios tras la caída");
  await v.pag.evaluate(() => window.reproductor.ir(40));
  await asentado();
  await v.pag.locator("[data-clip]").last().click();
  await rol("button", "Duplicar").click();
  await v.pag.getByText("Guardado", { exact: true }).waitFor();
  exige(true, "si el servicio se cae, el editor sigue y guarda al volver");

  // 300 clips.
  const doc = (await api(`/proyectos/${p}`)).doc;
  const c = doc.clips.find((x) => x.medio && !x.texto);
  const grande = { ...doc, clips: Array.from({ length: 300 }, (_, i) => ({ ...c, id: i + 1, inicio: i * 24, dura: 24, desde: (i % 4) * 1, transicion: "corte" })) };
  await api("/proyectos", { nombre: "Grande", doc: grande });
  await rol("button", "Proyectos").click();
  await rol("button", "Abrir Grande").click();
  await v.pag.locator("[data-clip]").first().waitFor();
  await listas();
  await v.pag.evaluate(() => window.reproductor.ir(24 * 150));
  await asentado();
  m = await tocar(5);
  exige(m.avance > 4.3, "un proyecto de 300 clips se reproduce con cortes cada segundo", m);
  await v.pag.evaluate(() => window.reproductor.ir(0));
  await rol("button", "Ver todo").click();
  const caja = await v.pag.locator("[data-clip]").nth(100).boundingBox();
  await v.pag.locator("[data-clip]").nth(100).click({ position: { x: caja.width / 2, y: 40 }, force: true });
  const ms = await v.pag.evaluate(async () => {
    const boton = [...document.querySelectorAll("button")].find((b) => b.textContent === "Mover después");
    const t = [];
    for (let i = 0; i < 10; i++) {
      const a = performance.now();
      boton.click();
      await new Promise((s) => requestAnimationFrame(() => setTimeout(s)));
      t.push(performance.now() - a);
    }
    return Math.round(t.sort((a, b) => a - b)[5]);
  });
  exige(ms < 150, "y cada edición se ve al momento", { ms });
  await foto("300");
} catch (e) {
  mal++;
  console.log("MAL ", e.stack);
  await foto("fallo").catch(() => {});
} finally {
  if (vive(v.p.pid)) await v.matar();
  await dormir(1000);
}
process.exit(mal ? 1 : 0);
