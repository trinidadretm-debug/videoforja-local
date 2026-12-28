/** Dibuja el icono de la aplicación y la imagen del instalador a partir de src/marca.svg. Uso: node app/iconos.mjs */
import { chromium } from "playwright-core";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const app = dirname(fileURLToPath(import.meta.url)), iconos = join(app, "src-tauri/icons");
const svg = readFileSync(join(app, "src/marca.svg"), "utf8");
const { version } = JSON.parse(readFileSync(join(app, "package.json"), "utf8"));
const letra = readFileSync(join(app, "node_modules/@fontsource-variable/archivo/files/archivo-latin-wght-normal.woff2")).toString("base64");
const nav = await chromium.launch({ channel: "msedge" });
const pag = await nav.newPage();

/** Puntos RGBA de una página dibujada a ese tamaño. */
async function dibujar(html, ancho, alto) {
  await pag.setViewportSize({ width: ancho, height: alto });
  await pag.setContent(`<style>@font-face{font-family:Archivo;font-weight:100 900;src:url(data:font/woff2;base64,${letra})}*{margin:0;box-sizing:border-box}body{width:${ancho}px;height:${alto}px;overflow:hidden}svg{display:block}</style>${html}`);
  await pag.evaluate(() => document.fonts.ready);
  const png = await pag.screenshot({ omitBackground: true });
  const puntos = await pag.evaluate(async (b64) => {
    const i = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = new OffscreenCanvas(i.width, i.height).getContext("2d");
    c.drawImage(i, 0, 0);
    return Array.from(c.getImageData(0, 0, i.width, i.height).data);
  }, png.toString("base64"));
  return { png, puntos };
}

/** Filas de abajo arriba y en orden azul, verde, rojo: así las guarda Windows. */
function filas(puntos, w, h, canales) {
  const paso = Math.ceil((w * canales) / 4) * 4, b = Buffer.alloc(paso * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = ((h - 1 - y) * w + x) * 4, d = y * paso + x * canales;
      b[d] = puntos[o + 2]; b[d + 1] = puntos[o + 1]; b[d + 2] = puntos[o];
      if (canales === 4) b[d + 3] = puntos[o + 3];
    }
  return b;
}
function cabecera(w, h, bits) {
  const c = Buffer.alloc(40);
  c.writeUInt32LE(40, 0); c.writeInt32LE(w, 4); c.writeInt32LE(h, 8); c.writeUInt16LE(1, 12); c.writeUInt16LE(bits, 14);
  return c;
}

// En pequeño solo se distingue el play: sin yunque ni chispas, y más grande.
const simple = svg.replace(/<g class="yunque".*?<\/g>/s, "").replace(/<g class="chispas".*?<\/g>/s, "").replace('class="play"', 'transform="translate(512 512) scale(1.45) translate(-552 -361)"');
const imagenes = [];
for (const n of [16, 20, 24, 32, 40, 48, 64, 128, 256]) {
  const { png, puntos } = await dibujar(n <= 32 ? simple : svg, n, n);
  imagenes.push([n, n === 256 ? png : Buffer.concat([cabecera(n, n * 2, 32), filas(puntos, n, n, 4), Buffer.alloc(Math.ceil(n / 32) * 4 * n)])]);
}
const ico = Buffer.alloc(6 + 16 * imagenes.length);
ico.writeUInt16LE(1, 2); ico.writeUInt16LE(imagenes.length, 4);
let sitio = ico.length;
imagenes.forEach(([n, b], i) => {
  const o = 6 + 16 * i;
  ico[o] = ico[o + 1] = n % 256; ico.writeUInt16LE(1, o + 4); ico.writeUInt16LE(32, o + 6); ico.writeUInt32LE(b.length, o + 8); ico.writeUInt32LE(sitio, o + 12);
  sitio += b.length;
});
writeFileSync(join(iconos, "icon.ico"), Buffer.concat([ico, ...imagenes.map(([, b]) => b)]));
writeFileSync(join(iconos, "icon.png"), (await dibujar(svg, 512, 512)).png);
copyFileSync(join(app, "src/marca.svg"), join(iconos, "icono.svg"));

// Banda izquierda del instalador, al triple para que se vea nítida en pantallas de mucha densidad.
const [w, h] = [492, 942];
const { png, puntos } = await dibujar(`<div style="width:${w}px;height:${h}px;background:radial-gradient(circle at 50% 34%,#5a2c17 0,#2a1d1a 34%,#1B1F24 66%);display:flex;flex-direction:column;align-items:center;font-family:Archivo;color:#E9ECEF">
<div style="width:300px;margin-top:170px">${svg}</div><div style="font-size:66px;font-weight:800;margin-top:64px;letter-spacing:-1px">VideoForja</div><div style="font-size:44px;font-weight:600;color:#F5B942">Local</div>
<div style="margin-top:auto;margin-bottom:54px;font-size:33px;color:#B4BCC4">Versión ${version}</div></div>`, w, h);
const datos = filas(puntos, w, h, 3), archivo = Buffer.alloc(14);
archivo.write("BM"); archivo.writeUInt32LE(54 + datos.length, 2); archivo.writeUInt32LE(54, 10);
writeFileSync(join(iconos, "instalador.bmp"), Buffer.concat([archivo, cabecera(w, h, 24), datos]));
if (process.argv[2]) {
  writeFileSync(join(process.argv[2], "banda.png"), png);
  await dibujar([16, 24, 32, 48, 64, 256].map((n) => `<div style="width:${n}px;float:left;margin:12px">${n <= 32 ? simple : svg}</div>`).join(""), 620, 290).then((x) => writeFileSync(join(process.argv[2], "iconos.png"), x.png));
}
await nav.close();
