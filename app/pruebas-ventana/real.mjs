/** La aplicación compilada con el modelo de verdad (unos 15 minutos). Uso: node pruebas-ventana/real.mjs <carpeta de datos> <imagen> [capturas]
 * Si la carpeta ya existe, retoma los trabajos que quedaron a medias en una ejecución anterior. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { RAIZ, Ventana, dormir, hasta, vive } from "./ventana.mjs";

const [carpeta, imagen, capturas] = process.argv.slice(2).map((x) => resolve(x));
if (!carpeta || !imagen) throw new Error("Indica una carpeta de datos y una imagen.");
const retomar = existsSync(carpeta);
mkdirSync(carpeta, { recursive: true });
const inicio = Date.now();
let mal = 0;
const exige = (ok, texto) => {
  mal += !ok;
  console.log(`[${Math.round((Date.now() - inicio) / 1000)} s]`, ok ? "BIEN" : "MAL ", texto);
};
const v = new Ventana(carpeta, "release");
const foto = (n) => capturas && v.pag.screenshot({ path: join(capturas, `real-${n}.png`), fullPage: true });
const rol = (r, name, exact = false) => v.pag.getByRole(r, { name, exact });
const terminar = (n) =>
  hasta(async () => {
    const t = (await v.estado()).trabajos[n];
    if (t?.estado === "error") throw new Error(JSON.stringify(t.error));
    return t?.estado === "terminado" && t;
  }, 900000, `trabajo ${n + 1}`);
const contar = (t) => {
  const { ancho, alto, segundos, pico, verificacion } = t.clips[0].resultado;
  exige(verificacion.correcto && !t.cambios.length, `${ancho} x ${alto}: ${segundos} s, ${JSON.stringify(pico)}, avisos: ${JSON.stringify(verificacion.avisos)}`);
};

async function pedirTrabajos() {
  await rol("button", "Modelos", true).click();
  const tarjeta = v.pag.getByRole("article", { name: "LTX-2.3" });
  await tarjeta.getByText("Instalado", { exact: true }).waitFor();
  await tarjeta.getByRole("button", { name: "Medir Alta, 16:9" }).click();
  await tarjeta.getByRole("button", { name: "Medir Alta, 9:16" }).click();
  exige(true, "LTX-2.3 aparece instalado y se piden dos mediciones en calidad alta");
  await rol("button", "Crear", true).click();

  await v.pag.getByText("Desde imagen", { exact: true }).click();
  await rol("button", /elige un archivo/).click();
  execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(RAIZ, "app/pruebas-ventana/elegir_archivo.ps1"), "-Proceso", String(v.p.pid), "-Ruta", imagen], { stdio: "inherit" });
  await v.pag.getByAltText("Imagen inicial elegida").waitFor();
  exige(true, "el cuadro de Windows elige la imagen y se ve en la pantalla");
  await rol("textbox", "Qué se ve").fill("The lighthouse beam turns slowly while waves roll toward the shore.");
  await rol("textbox", "Qué se oye").fill("Waves and seagulls.");
  await v.pag.getByText("1:1", { exact: true }).click();
  await rol("button", "Generar video").click();
}

try {
  await v.abrir();
  if (retomar) {
    await rol("button", "Continuar", true).click();
    exige(true, "ofrece continuar los trabajos que quedaron a medias");
  } else await pedirTrabajos();
  await v.pag.getByText(/Generando, paso [3-9] de 8/).waitFor({ timeout: 300000 });
  await foto("generando");
  exige(true, "se ve el paso real del modelo");
  contar(await terminar(0));
  await v.pag.locator("video").evaluate(async (x) => {
    while (x.readyState < 2) await new Promise((r) => setTimeout(r, 50));
  });
  await rol("button", "Reproducir", true).click();
  await rol("button", "Pausar", true).waitFor();
  await rol("button", "Reproducir", true).waitFor({ timeout: 20000 });
  const r = await v.pag.locator("video").evaluate((x) => ({ fin: x.ended, dura: x.duration, audio: x.webkitAudioDecodedByteCount }));
  exige(r.fin && r.dura > 5 && r.audio > 0, `el clip se reproduce entero y con sonido: ${JSON.stringify(r)}`);
  contar(await terminar(1));
  contar(await terminar(2));
  await rol("button", "Modelos", true).click();
  await rol("button", "Liberar memoria").click();
  await v.pag.getByText(/Motor cerrado/).waitFor({ timeout: 30000 });
  exige(true, "Liberar memoria cierra el motor");
  await foto("modelos");
  await rol("button", "Crear", true).click();
  await foto("crear");
  v.pedirCierre();
  await hasta(() => !vive(v.p.pid), 30000, "cierre");
  exige(v.conexion() === null, "sin trabajos en marcha, la ventana se cierra sin preguntar");
} catch (e) {
  exige(false, e.stack);
  await foto("fallo")?.catch(() => {});
} finally {
  if (vive(v.p.pid)) await v.matar();
  await dormir(1000);
}
process.exit(mal ? 1 : 0);
