/** Dev: captura o JSON de "Documentos Enviados" e abre a visualização do 1º documento. Somente leitura. */
import fs from "node:fs"
import path from "node:path"
import { FundosNetClient, FNET_BASE } from "../../lib/fundosnet/client"
import { loadSecrets } from "../../lib/secrets"

async function main() {
  const [conta, outDir] = process.argv.slice(2)
  fs.mkdirSync(outDir, { recursive: true })
  const fn = await FundosNetClient.launch()
  try {
    await fn.login(loadSecrets().fundosnet[conta])
    const respP = fn.page.waitForResponse((r) => r.url().includes("buscarDados"))
    await fn.page.goto(`${FNET_BASE}/documentosenviados/abrirDocumentosEnviados`)
    const resp = await respP
    const req = resp.request()
    fs.writeFileSync(path.join(outDir, "buscarDados-request.txt"), `${req.method()} ${req.url()}\n\n${req.postData() ?? ""}`)
    const json = await resp.json()
    fs.writeFileSync(path.join(outDir, "buscarDados.json"), JSON.stringify(json, null, 2))
    console.log("chaves:", Object.keys(json), "total:", json.recordsTotal ?? json.iTotalRecords)
    const item = json.data?.[0]
    for (const d of json.data ?? [])
      console.log(`${d.dataEntrega} | ${d.denominacaoSocial} | ${d.tipoDescricao} | ref ${d.dataReferencia} | v${d.versaoDocumento} | ${d.descricaoSituacaoDocumento}`)
    if (process.argv.includes("--ver") && item?.idDocumento) {
      await fn.page.goto(`${FNET_BASE}/documentosenviados/exibirVisualizarDocumentosEnviados?id=${item.idDocumento}`)
      await fn.page.waitForLoadState("networkidle")
      await fn.screenshot(path.join(outDir, "visualizar.png"))
      fs.writeFileSync(path.join(outDir, "visualizar.html"), await fn.page.content())
      console.log("visualizar url:", fn.page.url())
    }
  } finally {
    await fn.close()
  }
}
main().catch((e) => {
  console.error("ERRO:", e.message)
  process.exit(1)
})
