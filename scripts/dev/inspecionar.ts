/** Dev: conta elementos e tira print só da área visível de uma rota (somente leitura). */
import { chromium } from "playwright"

async function main() {
  const [url, png] = process.argv.slice(2)
  const browser = await chromium.launch({ channel: "msedge", headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.goto(url, { waitUntil: "networkidle" })
  await page.waitForTimeout(2000)
  const info = await page.evaluate(`({
    h1: document.querySelectorAll("h1").length,
    linhas: document.querySelectorAll("tbody tr").length,
    tabelas: document.querySelectorAll("table").length,
    altura: document.documentElement.scrollHeight,
  })`)
  console.log(JSON.stringify(info))
  await page.screenshot({ path: png })
  await browser.close()
}
main()
