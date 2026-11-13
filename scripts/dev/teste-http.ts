/** Dev: testa consulta ao Fundos.NET só por HTTP (sem navegador). Somente leitura. */
import { request } from "playwright"
import { loadSecrets } from "../../lib/secrets"

const BASE = "https://fnet.bmfbovespa.com.br/fnet"

async function main() {
  const [conta, ...cnpjs] = process.argv.slice(2)
  const cred = loadSecrets().fundosnet[conta]
  const t0 = Date.now()
  const ctx = await request.newContext({
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0",
  })
  const pg = await ctx.get(`${BASE}/login`)
  const html = await pg.text()
  const hidden = [...html.matchAll(/<input[^>]*type="hidden"[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g)].map((m) => [m[1], m[2]])
  console.log("login GET", pg.status(), "hidden:", hidden.map((h) => h[0]).join(","))
  const r = await ctx.post(`${BASE}/CaufLoginCaptcha`, { form: { usuario: cred.user, senha: cred.pass, ...Object.fromEntries(hidden) }, maxRedirects: 5 })
  console.log("login POST", r.status(), r.url())
  const env = await ctx.get(`${BASE}/documentosenviados/abrirDocumentosEnviados`)
  const envHtml = await env.text()
  const csrf = envHtml.match(/name="_csrf" content="([^"]+)"/)?.[1]
  const header = envHtml.match(/name="_csrf_header" content="([^"]+)"/)?.[1]
  console.log("enviados GET", env.status(), env.url(), "csrf:", !!csrf, header, `${Date.now() - t0}ms`)
  // variações de filtro para o fundo com muitos documentos
  const variacoes: Record<string, string>[] = [{ l: "100" }, { l: "500" }, { l: "100", dataInicial: "01/10/2026" }]
  for (const extra of variacoes) {
    const d = cnpjs[0].replace(/\D/g, "")
    const fmt = `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
    const q = await ctx.post(`${BASE}/documentosenviados/buscarDados`, {
      headers: { "X-Requested-With": "XMLHttpRequest" },
      form: { d: "1", s: "0", "o[0][dataEntrega]": "desc", idCategoriaDocumento: "0", idTipoDocumento: "0", idEspecieDocumento: "0", situacaoDocumento: "Ativo", cnpjFundo: fmt, ...extra },
    })
    const j = await q.json()
    const datas = j.data.map((e: { dataEntrega: string }) => e.dataEntrega)
    console.log(`  filtro ${JSON.stringify(extra)}: ${j.data.length} docs (total ${j.recordsFiltered}) — mais antigo ${datas.at(-1)}, mais novo ${datas[0]}`)
  }
  for (const c of cnpjs) {
    const d = c.replace(/\D/g, "")
    const fmt = `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
    const t = Date.now()
    const q = await ctx.post(`${BASE}/documentosenviados/buscarDados`, {
      headers: { ...(header && csrf ? { [header]: csrf } : {}), "X-Requested-With": "XMLHttpRequest" },
      form: { d: "1", s: "0", l: "100", "o[0][dataEntrega]": "desc", idCategoriaDocumento: "0", idTipoDocumento: "0", idEspecieDocumento: "0", situacaoDocumento: "Ativo", cnpjFundo: fmt },
    })
    const txt = await q.text()
    let resumo = txt.slice(0, 80)
    try {
      const j = JSON.parse(txt)
      const tri = j.data.filter((e: { tipoDescricao: string; dataReferencia: string }) => /Informe Trimestral/.test(e.tipoDescricao) && e.dataReferencia === "09/2026")
      resumo = `${j.data.length} docs; trimestral 09/2026: ${tri.map((e: { dataEntrega: string }) => e.dataEntrega).join(",") || "NÃO"}`
    } catch {}
    console.log(`  ${fmt} HTTP ${q.status()} ${Date.now() - t}ms — ${resumo}`)
  }
  await ctx.dispose()
}
main().catch((e) => {
  console.error("ERRO:", e.message)
  process.exit(1)
})
