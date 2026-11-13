/**
 * Dev: testa o fluxo da interface SEM entregar nada:
 *  1) no painel, clica "Simular" do Monday da Planner e acompanha a execução até terminar;
 *  2) abre "Executar" do Monday, escolhe "Anexar no Monday", confere que o botão fica travado
 *     sem a palavra ENVIAR — e fecha sem confirmar.
 */
import path from "node:path"
import { chromium } from "playwright"

async function main() {
  const [base, outDir] = process.argv.slice(2)
  const browser = await chromium.launch({ channel: "msedge", headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const erros: string[] = []
  page.on("pageerror", (e) => erros.push(e.message))

  await page.goto(`${base}/painel`, { waitUntil: "networkidle" })
  const cardPlanner = page.locator('[data-slot="card"]').filter({ hasText: "Planner" })
  const linhaMonday = cardPlanner.locator("div").filter({ has: page.locator("span", { hasText: /^Monday$/ }) }).last()

  // 1) simulação
  await linhaMonday.getByRole("button", { name: "Simular" }).click()
  await page.waitForURL(/\/execucoes\/.+/, { timeout: 30_000 })
  console.log("execução aberta:", page.url())
  await page.getByText("Concluída").first().waitFor({ timeout: 120_000 })
  await page.waitForTimeout(800)
  await page.screenshot({ path: path.join(outDir, "fluxo-1-simulacao.png") })
  console.log("chips:", (await page.locator("button.rounded-full").allInnerTexts()).join(" | "))

  // 2) diálogo de envio real (não confirma)
  await page.goto(`${base}/painel`, { waitUntil: "networkidle" })
  await linhaMonday.getByRole("button", { name: /Executar/ }).click()
  const dlg = page.getByRole("dialog")
  await dlg.waitFor()
  await dlg.getByRole("button", { name: "Anexar no Monday" }).click()
  const confirmar = dlg.getByRole("button", { name: "Confirmar envio" })
  console.log("botão confirmar desabilitado sem ENVIAR:", await confirmar.isDisabled())
  await dlg.getByLabel(/Digite/).fill("ENVIAR")
  console.log("habilitado após digitar ENVIAR:", await confirmar.isEnabled())
  await page.mouse.move(5, 5)
  await page.waitForTimeout(800)
  const simular = dlg.getByRole("button", { name: "Simular", exact: true })
  console.log(
    "estilo do 'Simular' não selecionado:",
    await simular.evaluate((el) => {
      const s = getComputedStyle(el)
      return `bg=${s.backgroundColor} cor=${s.color} foco=${document.activeElement === el}`
    })
  )
  await page.screenshot({ path: path.join(outDir, "fluxo-2-dialogo.png") })
  await dlg.getByRole("button", { name: "Cancelar" }).click() // fecha SEM enviar
  await dlg.waitFor({ state: "hidden" })
  console.log("diálogo fechado sem enviar")

  if (erros.length) console.log("ERROS NA PÁGINA:\n" + erros.join("\n"))
  await browser.close()
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
