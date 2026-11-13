/** Dev: tira prints das telas do app local (somente leitura — não inicia execuções). */
import fs from "node:fs"
import path from "node:path"
import { chromium } from "playwright"

async function main() {
  const [base, outDir, ...rotas] = process.argv.slice(2)
  fs.mkdirSync(outDir, { recursive: true })
  const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const erros: string[] = []
  page.on("console", (m) => m.type() === "error" && erros.push(`[console] ${m.text()}`))
  page.on("pageerror", (e) => erros.push(`[pageerror] ${e.message}`))
  for (const r of rotas.length ? rotas : ["/", "/painel", "/execucoes"]) {
    const resp = await page.goto(base + r, { waitUntil: "networkidle", timeout: 120_000 })
    await page.waitForTimeout(2500)
    const nome = (r.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "") || "home") + ".png"
    await page.screenshot({ path: path.join(outDir, nome), fullPage: r !== "/" })
    console.log(`${resp?.status()} ${r} -> ${nome}`)
  }
  if (erros.length) console.log("ERROS:\n" + erros.join("\n"))
  await browser.close()
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
