/** Revisa el manual en Edge: accesibilidad, enlaces, imágenes y que no pida nada a internet. Uso: node pruebas-ventana/manual.mjs [capturas] */
import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { RAIZ } from "./ventana.mjs";
const nav = await chromium.launch({ channel: "msedge" });
const p = await nav.newPage();
const fuera = [];
p.on("request", (r) => /^https?:/.test(r.url()) && fuera.push(r.url()));
await p.goto(pathToFileURL(join(RAIZ, "manual/Manual de VideoForja.html")).href);
await p.evaluate(readFileSync(join(RAIZ, "app/node_modules/axe-core/axe.min.js"), "utf8"));
let mal = 0;
for (const w of [1280, 390]) {
  await p.setViewportSize({ width: w, height: 900 });
  const r = await p.evaluate(async () => ({
    faltas: (await axe.run()).violations.map((x) => `${x.id}: ${x.nodes[0].html.slice(0, 160)}`),
    rotas: [...document.images].filter((i) => !i.naturalWidth).map((i) => i.getAttribute("src")),
    anclas: [...document.querySelectorAll("a[href^='#']")].filter((a) => !document.querySelector(a.getAttribute("href"))).length,
    letra: document.fonts.check("16px Archivo"),
    desborda: document.documentElement.scrollWidth > innerWidth,
  }));
  const bien = !r.faltas.length && !r.rotas.length && !r.anclas && r.letra && !r.desborda && !fuera.length;
  mal += !bien;
  console.log(bien ? "BIEN" : "MAL ", `manual a ${w} px`, bien ? "" : JSON.stringify({ ...r, fuera }, null, 1));
  if (process.argv[2]) await p.screenshot({ path: join(process.argv[2], `manual-${w}.png`) });
}
await nav.close();
process.exit(mal ? 1 : 0);
