import fs from "node:fs"
import path from "node:path"
import dotenv from "dotenv"

export type Credencial = { user: string; pass: string }

export type Secrets = {
  /** chave = id da conta (ex.: "ID", "LIMINE_AZUMI"), referenciada em config/administradoras.json */
  fundosnet: Record<string, Credencial>
  raw: Record<string, string>
}

/**
 * Lê .env.local diretamente (sem expansão de variáveis — senhas podem conter "$").
 * Contas Fundos.NET seguem o padrão FUNDOSNET_<CONTA>_USER / FUNDOSNET_<CONTA>_PASS.
 */
const PREFIXOS = /^(FUNDOSNET_|MONDAY_|SMTP_)/

export function loadSecrets(root = process.cwd()): Secrets {
  // variáveis de ambiente (Vercel: Settings → Environment Variables) ...
  const raw: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (PREFIXOS.test(k) && v) raw[k] = v
  // ... e, no computador, o .env.local lido sem expansão de "$" (prevalece sobre o que o Next carregou)
  for (const f of [".env", ".env.local"]) {
    // lido em tempo de execução; não deve ser rastreado/empacotado pelo bundler
    const p = path.join(/*turbopackIgnore: true*/ root, f)
    if (fs.existsSync(p)) Object.assign(raw, dotenv.parse(fs.readFileSync(p, "utf8")))
  }
  const fundosnet: Record<string, Credencial> = {}
  for (const [k, v] of Object.entries(raw)) {
    const m = k.match(/^FUNDOSNET_(.+)_USER$/)
    if (!m) continue
    const pass = raw[`FUNDOSNET_${m[1]}_PASS`]
    if (pass) fundosnet[m[1]] = { user: v.replace(/\D/g, ""), pass }
  }
  return { fundosnet, raw }
}
