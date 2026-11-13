/** Dev: mede a cor média dos cantos de uma imagem servida pelo app (fundo "chapado" da escultura). */
import { chromium } from "playwright"

async function main() {
  const [url] = process.argv.slice(2)
  const browser = await chromium.launch({ channel: "msedge", headless: true })
  const page = await browser.newPage()
  await page.goto(new URL("/", url).href, { waitUntil: "domcontentloaded" })
  const cor = await page.evaluate(`(async () => {
    const img = new Image(); img.src = ${JSON.stringify(url)}; await img.decode();
    const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const x = c.getContext("2d"); x.drawImage(img, 0, 0);
    const p = Math.round(c.width * 0.012); let r = 0, g = 0, b = 0, n = 0;
    for (const [cx, cy] of [[0,0],[c.width-p,0],[0,c.height-p],[c.width-p,c.height-p]]) {
      const d = x.getImageData(cx, cy, p, p).data;
      for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i+1]; b += d[i+2]; n++ }
    }
    const h = (v) => Math.round(v / n).toString(16).padStart(2, "0");
    return "#" + h(r) + h(g) + h(b);
  })()`)
  console.log(cor)
  await browser.close()
}
main()
