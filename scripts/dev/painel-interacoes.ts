/** Dev: prints do painel com detalhes abertos e menu aberto (somente leitura — não executa nada). */
import path from "node:path"
import { chromium } from "playwright"

async function main() {
  const [base, outDir] = process.argv.slice(2)
  const browser = await chromium.launch({ channel: "msedge", headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  const erros: string[] = []
  page.on("pageerror", (e) => erros.push(e.message))
  await page.goto(`${base}/painel`, { waitUntil: "domcontentloaded" })
  await page.getByText("Precisa de você").waitFor({ timeout: 60_000 })
  await page.waitForTimeout(1500)
  await page.screenshot({ path: path.join(outDir, "1-painel.png"), fullPage: true })

  const limine = page.locator("article").filter({ has: page.getByRole("heading", { name: "Limine" }) })
  await limine.getByRole("button", { name: "Detalhes" }).click()
  await page.waitForTimeout(400)
  await limine.screenshot({ path: path.join(outDir, "2-limine-detalhes.png") })

  const id = page.locator("article").filter({ has: page.getByRole("heading", { name: "ID Corretora" }) })
  await id.getByRole("button", { name: /Mais ações/ }).click()
  await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(outDir, "3-menu.png") })
  await page.keyboard.press("Escape")

  await page.setViewportSize({ width: 390, height: 900 })
  await page.waitForTimeout(500)
  await page.screenshot({ path: path.join(outDir, "4-celular.png"), fullPage: false })

  if (erros.length) console.log("ERROS:\n" + erros.join("\n"))
  console.log("ok")
  await browser.close()
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
