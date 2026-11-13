/**
 * Dev/auditoria: para cada PDF em Publicados, confere no Fundos.NET (HTTP, somente leitura) se o CNPJ do nome
 * do arquivo pertence a um fundo com nome compatível e se há entrega do trimestre.
 */
import { carregarConfig, resolverPasta } from "../../lib/config"
import { listarPdfs } from "../../lib/arquivos"
import { ConsultaFnet } from "../../lib/fundosnet/consulta"
import { acharEntrega, type Entrega } from "../../lib/fundosnet/comum"
import { nomesConferem } from "../../lib/protocolos"
import { loadSecrets } from "../../lib/secrets"

async function main() {
  const cfg = carregarConfig()
  const sec = loadSecrets()
  const ref = cfg.trimestre.dataReferencia
  const tipo = new RegExp(cfg.fundosnet.tipo, "i")
  for (const adm of cfg.administradoras.filter((a) => a.canais.includes("fundosnet") && a.pastas.publicados)) {
    const c = new ConsultaFnet(sec.fundosnet[adm.contaFundosnet!])
    const pubs = listarPdfs(resolverPasta(cfg, adm.pastas.publicados!)).filter((a) => a.cnpj)
    const fila = [...pubs]
    const divergentes: string[] = []
    const semEntrega: string[] = []
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        for (let a = fila.shift(); a; a = fila.shift()) {
          let lista: Entrega[] = []
          try {
            lista = await c.entregas(a.cnpj!, ref)
          } catch (e) {
            semEntrega.push(`${a.nome} — erro: ${e instanceof Error ? e.message : e}`)
            continue
          }
          const e = acharEntrega(lista, tipo, ref)
          if (!e) semEntrega.push(a.nome)
          else if (!nomesConferem(a.fundo, e.denominacaoSocial)) divergentes.push(`${a.nome}  ⇢  Fundos.NET: ${e.denominacaoSocial.trim()}`)
        }
      })
    )
    console.log(`\n${adm.id}: ${pubs.length} publicados — ${divergentes.length} com nome divergente, ${semEntrega.length} sem entrega ${ref}`)
    for (const d of divergentes) console.log(`  ≠ ${d}`)
    for (const s of semEntrega) console.log(`  ∅ ${s}`)

    // pendentes (pastas de origem): compara com o nome de qualquer documento recente do fundo
    const pend = adm.pastas.origem.flatMap((p) => listarPdfs(resolverPasta(cfg, p))).filter((a) => a.cnpj)
    if (!pend.length) continue
    console.log(`  — ${pend.length} pendente(s) a enviar:`)
    for (const a of pend) {
      const lista = await c.entregas(a.cnpj!, "01/2026") // janela maior só para achar o nome
      const nome = lista[0]?.denominacaoSocial?.trim()
      const ok = !nome || nomesConferem(a.fundo, nome)
      console.log(`    ${ok ? "ok" : "≠ "} ${a.fundo}${nome ? `  ⇢  ${nome}` : "  (sem documentos recentes para comparar)"}`)
    }
  }
}
main().catch((e) => {
  console.error("ERRO:", e.message)
  process.exit(1)
})
