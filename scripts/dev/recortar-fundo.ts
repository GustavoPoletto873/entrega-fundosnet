/**
 * Dev: gera uma versão da escultura com o fundo (#111111) transparente, para o hero funcionar sobre
 * preto puro. Com alpha, o componente usa o recorte em vez de "tingir" pela razão fundo-da-página /
 * fundo-da-imagem (que zera tudo quando a página é #000).
 *
 *   npx tsx scripts/dev/recortar-fundo.ts <url-da-imagem> <saida.webp>
 */
import fs from "node:fs"
import { chromium } from "playwright"

async function main() {
  const [url, saida] = process.argv.slice(2)
  const browser = await chromium.launch({ channel: "msedge", headless: true })
  const page = await browser.newPage()
  await page.goto(new URL("/", url).href, { waitUntil: "domcontentloaded" })
  const dataUrl = (await page.evaluate(`(async () => {
    const img = new Image(); img.src = ${JSON.stringify(url)}; await img.decode();
    const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const x = c.getContext("2d"); x.drawImage(img, 0, 0);
    const im = x.getImageData(0, 0, c.width, c.height); const d = im.data;
    const BG = 17; // #111111
    const ss = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t) };
    for (let i = 0; i < d.length; i += 4) {
      const m = Math.max(d[i], d[i+1], d[i+2]) - BG;
      d[i+3] = Math.round(255 * ss(3, 16, m));
    }
    x.putImageData(im, 0, 0);
    return c.toDataURL("image/webp", 0.92);
  })()`)) as string
  fs.writeFileSync(saida, Buffer.from(dataUrl.split(",")[1], "base64"))
  console.log(`${saida} (${Math.round(fs.statSync(saida).size / 1024)} KB)`)
  await browser.close()
}
main()
