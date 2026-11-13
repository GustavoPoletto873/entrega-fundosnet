/** Dev: confere se o filtro por CNPJ de "Documentos Enviados" é aplicado pelo servidor. Somente leitura. */
import { FundosNetClient, formatarCnpj } from "../../lib/fundosnet/client"
import { loadSecrets } from "../../lib/secrets"

async function main() {
  const [conta, ...cnpjs] = process.argv.slice(2)
  const fn = await FundosNetClient.launch()
  try {
    await fn.login(loadSecrets().fundosnet[conta])
    for (const c of cnpjs) {
      const l = await fn.consultarEntregas(c, "09/2026")
      const nomes = [...new Set(l.map((e) => e.denominacaoSocial))]
      console.log(`${formatarCnpj(c)}: ${l.length} entrega(s), ${nomes.length} nome(s) distinto(s): ${nomes.slice(0, 3).join(" | ")}`)
    }
  } finally {
    await fn.close()
  }
}
main().catch((e) => {
  console.error("ERRO:", e.message)
  process.exit(1)
})
