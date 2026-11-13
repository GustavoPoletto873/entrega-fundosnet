/** Dev: Publicados × Protocolos por administradora (somente leitura, arquivos locais). */
import fs from "node:fs"
import path from "node:path"
import { carregarConfig, resolverPasta } from "../../lib/config"
import { listarPdfs } from "../../lib/arquivos"
import { conferirProtocolos } from "../../lib/protocolos"

const cfg = carregarConfig()
const filtro = process.argv[2]

function todos(p: string): string[] {
  if (!fs.existsSync(p)) return []
  return fs.readdirSync(p, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? todos(path.join(p, d.name)) : /\.pdf$/i.test(d.name) ? [path.join(p, d.name)] : []))
}

for (const a of cfg.administradoras) {
  if (filtro && a.id !== filtro) continue
  const c = conferirProtocolos(cfg, a)
  if (!c) continue
  console.log(`${a.id.padEnd(8)} publicados=${c.publicados} com protocolo=${c.comProtocolo} faltando=${c.faltando.length}`)
  if (!filtro) continue
  for (const f of c.faltando) console.log(`   - ${f.nome}`)
  // protocolos que não correspondem a nenhum publicado (nome diferente? duplicado?)
  const pubs = listarPdfs(resolverPasta(cfg, a.pastas.publicados!))
  const cnpjs = pubs.map((p) => p.cnpj).filter(Boolean) as string[]
  const orfaos = todos(resolverPasta(cfg, a.pastas.protocolos!)).filter((p) => {
    const dig = path.basename(p).replace(/\D/g, "")
    return !cnpjs.some((c) => dig.includes(c))
  })
  console.log(`   protocolos sem CNPJ de publicado: ${orfaos.length}`)
  for (const o of orfaos) console.log(`   ? ${path.relative(resolverPasta(cfg, a.pastas.protocolos!), o)}`)
}
