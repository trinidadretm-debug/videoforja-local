/** Une en la aplicación compilada los clips que ya generó el modelo. Uso: node pruebas-ventana/real_unir.mjs <COPIA de una carpeta de datos> [capturas] */
import { join, resolve } from "node:path";
import { Ventana, dormir, hasta, vive } from "./ventana.mjs";

const [carpeta, capturas] = process.argv.slice(2).map((x) => resolve(x));
if (!carpeta) throw new Error("Indica una copia de una carpeta de datos con un video de varios clips.");
const v = new Ventana(carpeta, "release");
let mal = 0;
try {
  await v.abrir();
  const antes = await v.estado();
  const t = antes.trabajos.find((x) => x.clips.filter((c) => c.resultado).length > 1);
  console.log("trabajos:", antes.trabajos.length, "clips:", t.clips.length, "motor:", t.motor);
  await v.pag.getByRole("button", { name: `Ver: ${t.ve}`, exact: true }).click();
  await v.pag.getByRole("button", { name: "Clip 2", exact: true }).waitFor();
  await v.pag.getByRole("button", { name: "Llevar a Unir" }).click();
  await v.pag.locator("[data-fila]").nth(1).waitFor();
  await v.pag.getByText(/se copia sin recodificar/).waitFor();
  await v.pag.getByRole("button", { name: "Unir y exportar" }).click();
  const e = await hasta(async () => ((x) => x && !["en_cola", "exportando", "guardando"].includes(x.estado) && x)((await v.estado()).exportaciones.at(-1)), 30000, "exportación");
  await v.pag.getByRole("button", { name: `Ver ${e.nombre}` }).click();
  await v.pag.getByRole("region", { name: "Vista previa y exportación" }).getByRole("button", { name: "Reproducir" }).click();
  const video = v.pag.locator(`video[aria-label="Video: ${e.nombre}"]`);
  await hasta(() => video.evaluate((x) => x.ended), 30000, "reproducción");
  const r = await video.evaluate((x) => ({ dura: x.duration, audio: x.webkitAudioDecodedByteCount }));
  mal = !(e.estado === "terminada" && e.resultado.sin_recodificar && e.resultado.ia && r.audio > 0);
  console.log(mal ? "MAL " : "BIEN", JSON.stringify(e.resultado), JSON.stringify(r));
  if (capturas) await v.pag.screenshot({ path: join(capturas, "real-unir.png"), fullPage: true });
} catch (e) {
  mal = 1;
  console.log("MAL ", e.stack);
  if (capturas) await v.pag?.screenshot({ path: join(capturas, "real-unir-fallo.png"), fullPage: true }).catch(() => {});
} finally {
  if (vive(v.p.pid)) await v.matar();
  await dormir(1000);
}
process.exit(mal ? 1 : 0);
