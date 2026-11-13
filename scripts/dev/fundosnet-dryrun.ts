/**
 * Ensaio do Envio Simples: preenche tudo e roda a validação do site, mas NUNCA clica em "Enviar".
 *
 *   npx tsx scripts/dev/fundosnet-dryrun.ts <conta> <pdf> <MM/AAAA> <outDir> [--headed]
 *   ATENÇÃO: use só PDFs de fundos JÁ publicados — a conta é compartilhada com quem envia manualmente.
 */
import path from "node:path"
import { FundosNetClient } from "../../lib/fundosnet/client"
import { loadSecrets } from "../../lib/secrets"
import { parseNomeArquivo } from "../../lib/arquivos"

async function main() {
  const args = process.argv.slice(2)
  const headed = args.includes("--headed")
  const [conta, pdf, dataRef, outDir] = args.filter((a) => !a.startsWith("--"))
  const cred = loadSecrets().fundosnet[conta]
  if (!cred) throw new Error(`conta desconhecida: ${conta}`)
  const info = parseNomeArquivo(path.basename(pdf))
  if (!info.cnpj) throw new Error(`sem CNPJ no nome: ${pdf}`)

  const fn = await FundosNetClient.launch({ headless: !headed })
  try {
    await fn.login(cred)
    await fn.abrirEnvioSimples()
    await fn.selecionarFundo(info.cnpj)
    console.log("categorias:", (await fn.opcoes("categoriaDocumento")).map((o) => o.text).join(" | "))
    await fn.escolher("categoriaDocumento", "Informes Peri[oó]dicos")
    await fn.page.waitForTimeout(1500)
    console.log("tipos:", (await fn.opcoes("tipoDocumento")).map((o) => o.text).join(" | "))
    await fn.escolher("tipoDocumento", "^Informe Trimestral$")
    await fn.page.waitForTimeout(1500)
    console.log("espécies:", (await fn.opcoes("especieDocumento")).map((o) => o.text).join(" | "))
    console.log("título data:", await fn.page.locator("#tituloData").innerText().catch(() => "?"))
    await fn.screenshot(path.join(outDir, "dry-1-selecionado.png"))
    await fn.preencherDataReferencia(dataRef)
    await fn.anexar(pdf)
    await fn.screenshot(path.join(outDir, "dry-2-preenchido.png"))
    const v = await fn.validar()
    console.log("validação:", JSON.stringify(v, null, 2))
  } finally {
    await fn.screenshot(path.join(outDir, "dry-final.png")).catch(() => {})
    await fn.close()
  }
}

main().catch((e) => {
  console.error("ERRO:", e.message)
  process.exit(1)
})
