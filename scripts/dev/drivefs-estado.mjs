// Dev: consulta (SOMENTE LEITURA) o banco de metadados do Google Drive para computador, para ver
// em que pasta a nuvem tem um arquivo e se há sincronização pendente.
//   node scripts/dev/drivefs-estado.mjs <db> esquema
//   node scripts/dev/drivefs-estado.mjs <db> arquivos <trecho1> [trecho2 ...]
import { DatabaseSync } from "node:sqlite"

const [db, cmd, ...args] = process.argv.slice(2)
const con = new DatabaseSync(db, { readOnly: true })

if (cmd === "esquema") {
  for (const { name, sql } of con.prepare("select name, sql from sqlite_master where type='table'").all()) {
    console.log(`\n# ${name}\n${(sql ?? "").replace(/\s+/g, " ").slice(0, 600)}`)
  }
} else if (cmd === "arquivos") {
  for (const t of args) {
    const linhas = con.prepare("select * from items where local_title like ? limit 6").all(`%${t}%`)
    for (const l of linhas) {
      const pais = con.prepare("select parent_stable_id from stable_parents where item_stable_id = ?").all(l.stable_id)
      const nomesPais = pais.map((p) => con.prepare("select local_title from items where stable_id = ?").get(p.parent_stable_id)?.local_title)
      const resumo = Object.fromEntries(Object.entries(l).filter(([k, v]) => v !== null && !/proto|blob|thumbnail/i.test(k) && typeof v !== "object"))
      console.log(`${l.local_title}  ⇢ pasta(s): ${nomesPais.join(", ")}\n   ${JSON.stringify(resumo).slice(0, 700)}`)
    }
  }
}
con.close()
