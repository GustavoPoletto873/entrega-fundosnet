import fs from "node:fs"
import { carregarConfig } from "@/lib/config"
import { loadSecrets } from "@/lib/secrets"
import { ConsultaFnet } from "@/lib/fundosnet/consulta"
import { MondayClient } from "@/lib/monday"
import { naVercel } from "@/lib/rede"
import { erroJson } from "@/lib/api"

/**
 * Diagnóstico do ambiente — principalmente para o app publicado na Vercel:
 * o Fundos.NET aceita login vindo deste servidor? O Monday responde? O Drive (G:) existe aqui?
 * Só lê: faz login e uma consulta vazia, não envia nada.
 */
export const maxDuration = 60

async function medir<T>(fn: () => Promise<T>) {
  const t = Date.now()
  try {
    const r = await fn()
    return { ok: true as const, ms: Date.now() - t, ...r }
  } catch (e) {
    return { ok: false as const, ms: Date.now() - t, erro: e instanceof Error ? e.message : String(e) }
  }
}

export async function GET() {
  try {
    return await diagnosticar()
  } catch (e) {
    return erroJson(e)
  }
}

async function diagnosticar() {
  const cfg = carregarConfig()
  const sec = loadSecrets()

  const ipSaida = await medir(async () => {
    const r = await fetch("https://api.ipify.org?format=json", { signal: AbortSignal.timeout(8000) })
    return { ip: ((await r.json()) as { ip: string }).ip }
  })

  const fundosnet: Record<string, Awaited<ReturnType<typeof medir>>> = {}
  for (const [conta, cred] of Object.entries(sec.fundosnet)) {
    fundosnet[conta] = await medir(async () => {
      const c = new ConsultaFnet(cred)
      await c.testarLogin()
      // consulta de um CNPJ inexistente: prova que a sessão funciona sem tocar em nenhum fundo
      const lista = await c.entregas("00000000000000", cfg.trimestre.dataReferencia)
      return { consulta: `ok (${lista.length} documentos)` }
    })
  }

  const monday = await medir(async () => {
    const d = await MondayClient.doEnv().gql<{ me: { name: string } }>("query { me { name } }")
    return { usuario: d.me.name }
  })

  return Response.json({
    ambiente: naVercel() ? "vercel" : "computador",
    regiao: process.env.VERCEL_REGION ?? null,
    ipSaida,
    driveLocal: { pastaBase: cfg.trimestre.pastaBase, existe: fs.existsSync(cfg.trimestre.pastaBase) },
    credenciais: { fundosnet: Object.keys(sec.fundosnet), monday: !!sec.raw.MONDAY_TOKEN, smtp: !!sec.raw.SMTP_PASS },
    fundosnet,
    monday,
  })
}
