import fs from "node:fs"
import { listar } from "./vfs"
import path from "node:path"

/**
 * fundosnet — entrega à CVM (Envio Simples)
 * interno   — anexa protocolo (e relatório, se configurado) por fundo no quadro interno (Lastro 2026)
 * pacote    — zips (relatórios / protocolos) com nomes padronizados numa linha do board EXT da administradora
 * email     — envio por e-mail
 * monday    — (legado) um PDF por fundo no board EXT
 */
export type Canal = "fundosnet" | "interno" | "pacote" | "email" | "monday"

export type EmailCfg = {
  para: string[]
  cc?: string[]
  assunto: string
  /** HTML; placeholders: {nome} {trimestre} {ref} {parte} {partes} {qtdArquivos} {lista} (fundos do e-mail) */
  corpo: string
}

export type MondayAdmCfg = {
  /** board "-EXT" da administradora no workspace Auditoria de Lastro */
  boardId: number
  /** grupo do trimestre; padrão: trimestre.grupoMonday */
  grupo?: string
  /** de onde vêm os PDFs a anexar; padrão: pastas.origem */
  pastas?: string[]
}

export type AdministradoraCfg = {
  id: string
  nome: string
  /** canais de entrega, na ordem em que acontecem (ex.: Fundos.NET e depois Monday) */
  canais: Canal[]
  contaFundosnet?: string
  /** valor da coluna "Cliente" no quadro interno (ex.: "ID", "RX ASSET (BLUEWAVE)") */
  clienteInterno?: string
  /**
   * Conferência antes de publicar: no cadastro da CVM, o fundo precisa ter um destes CNPJs no papel indicado
   * (administrador, para as administradoras; gestor, para clientes que são gestoras — ex.: RX, Solis).
   */
  cvm?: { papel: "administrador" | "gestor"; cnpjs: string[] }
  monday?: MondayAdmCfg
  pastas: {
    /** pasta da administradora dentro do trimestre (ex.: "QI TECH"); o pacote é montado nela */
    raiz?: string
    /** PDFs ainda não entregues (relativas a trimestre.pastaBase, ou absolutas) */
    origem: string[]
    /** para onde vão os PDFs entregues no Fundos.NET */
    publicados?: string
    protocolos?: string
    /** relatórios NIX */
    nix?: string[]
    /** onde mais procurar relatórios que faltam (recursivo), além das pastas "de relatórios" acima das configuradas */
    busca?: string[]
    /** versões refeitas depois do envio: substituem a da origem com o mesmo CNPJ (aceita curinga, ex.: "CONCLUIDOS *") */
    revisoes?: string[]
  }
  email?: EmailCfg
}

export type MondayInternoCfg = {
  boardId: number
  grupo: string
  colunaCnpj: string
  /** outra coluna com o CNPJ (ex.: a formatada): usada quando a principal não tem um CNPJ válido */
  colunaCnpjAlternativa?: string
  colunaCliente?: string
  colunaProtocolo: string
  /** coluna de arquivo para o relatório CVM por fundo (null = não anexa relatório) */
  colunaRelatorio?: string | null
}

export type Config = {
  /** extenso: como o trimestre aparece nos nomes padronizados (ex.: "3° TRIMESTRE") */
  trimestre: { rotulo: string; extenso: string; dataReferencia: string; grupoMonday: string; pastaBase: string }
  fundosnet: { navegador: string; categoria: string; tipo: string; especie?: string; pausaEntreEnviosMs: number }
  /** padrões de nome. Placeholders: {cnpj} {nome} {trimestre} {ref} (MM-AAAA) {rotulo} */
  nomes: { protocolo: string; relatorio: string; nix: string; pastaPacote: string }
  monday: { workspaceId?: number; colunaCnpj: string; colunaArquivo: string; interno?: MondayInternoCfg }
  email: {
    /** endereço que aparece como remetente */
    remetente: string
    /** smtp: Microsoft 365 com usuário/senha do remetente (.env.local). outlook: Outlook clássico configurado na máquina. */
    transporte: "smtp" | "outlook"
    smtp?: { host: string; porta: number }
    maxMbPorEmail: number
  }
  administradoras: AdministradoraCfg[]
}

export const RAIZ = process.cwd()
export const CONFIG_PATH = path.join(RAIZ, "config", "administradoras.json")
export const DATA_DIR = path.join(RAIZ, "data")

export function carregarConfig(): Config {
  const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")) as Config
  const ids = new Set<string>()
  for (const a of cfg.administradoras) {
    if (ids.has(a.id)) throw new Error(`Administradora duplicada na config: ${a.id}`)
    ids.add(a.id)
    if (!Array.isArray(a.canais) || !a.canais.length) throw new Error(`${a.id}: informe "canais" (fundosnet, monday, email)`)
    if (a.canais.includes("fundosnet") && !a.contaFundosnet) throw new Error(`${a.id}: canal fundosnet exige "contaFundosnet"`)
    if ((a.canais.includes("monday") || a.canais.includes("pacote")) && !a.monday?.boardId) throw new Error(`${a.id}: canais monday/pacote exigem "monday.boardId" (board EXT)`)
    if (a.canais.includes("interno") && !cfg.monday.interno) throw new Error(`${a.id}: canal interno exige "monday.interno" na config`)
    if (a.canais.includes("email") && !a.email) throw new Error(`${a.id}: canal email exige o bloco "email"`)
  }
  if (!/^\d{2}\/\d{4}$/.test(cfg.trimestre.dataReferencia))
    throw new Error(`trimestre.dataReferencia deve ser MM/AAAA (ex.: 09/2026), veio "${cfg.trimestre.dataReferencia}"`)
  return cfg
}

export function salvarConfig(cfg: Config) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + "\n", "utf8")
}

export function resolverPasta(cfg: Config, p: string) {
  if (process.platform !== "win32") {
    // app publicado (Linux): a config usa caminhos do Windows ("G:\...", "ID\_Relatórios CVM"); aqui tudo vira "/"
    // para que path.join/basename funcionem — a leitura é feita pelo retrato que o navegador manda (lib/vfs)
    const base = cfg.trimestre.pastaBase.replace(/\\/g, "/")
    const rel = p.replace(/\\/g, "/")
    return /^[a-z]:\//i.test(rel) || rel.startsWith("/") ? rel : path.posix.join(base, rel)
  }
  return path.isAbsolute(p) ? p : path.join(/*turbopackIgnore: true*/ cfg.trimestre.pastaBase, p)
}

export function administradora(cfg: Config, id: string): AdministradoraCfg {
  const a = cfg.administradoras.find((x) => x.id.toLowerCase() === id.toLowerCase())
  if (!a) throw new Error(`Administradora "${id}" não está em config/administradoras.json (${cfg.administradoras.map((x) => x.id).join(", ")})`)
  return a
}

/** Pastas de onde sai o que vai para o Monday (para quem entrega na CVM: os já publicados). */
/**
 * Pastas da config com curinga no último trecho ("PLANNER\Relatórios CVM\PARTE *") viram as subpastas que
 * existem, em ordem natural (PARTE 2 antes de PARTE 10). Pasta nova que segue o padrão entra sozinha.
 */
export function expandirPastas(cfg: Config, lista: string[] | undefined): string[] {
  const out: string[] = []
  for (const p of lista ?? []) {
    const m = p.match(/^(.*)[\\/]([^\\/]*\*[^\\/]*)$/)
    if (!m) {
      out.push(p)
      continue
    }
    const [, pai, padrao] = m
    const re = new RegExp(`^${padrao.split("*").map((t) => t.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`, "i")
    const subs = listar(resolverPasta(cfg, pai))
      .filter((d) => d.dir && re.test(d.nome))
      .map((d) => d.nome)
      .sort((a, b) => a.localeCompare(b, "pt-BR", { numeric: true }))
    for (const s of subs) out.push(`${pai}\\${s}`)
  }
  return out
}

export function pastasMonday(cfg: Config, adm: AdministradoraCfg): string[] {
  return expandirPastas(cfg, adm.monday?.pastas ?? adm.pastas.origem)
}

export function grupoMonday(cfg: Config, adm: AdministradoraCfg): string {
  return adm.monday?.grupo ?? cfg.trimestre.grupoMonday
}

/** Preenche {placeholders} de um template. */
export function preencher(tpl: string, vars: Record<string, string | number>) {
  return tpl.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m))
}

/* ── nomes padronizados ─────────────────────────────────────────────── */

function semInvalidos(s: string) {
  return s
    .replace(/[/\\]/g, "-")
    .replace(/[<>:"|?*\u0000-\u001f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

function vars(cfg: Config, cnpj: string, nome: string) {
  return { cnpj, nome: semInvalidos(nome), trimestre: cfg.trimestre.extenso, ref: cfg.trimestre.dataReferencia.replace("/", "-"), rotulo: cfg.trimestre.rotulo }
}

/** "28296597000182_Informes_Periódicos_-_Informe_Trimestral_09-2026.pdf" */
export function nomeProtocoloPadrao(cfg: Config, cnpj: string) {
  return semInvalidos(preencher(cfg.nomes.protocolo, vars(cfg, cnpj, "")))
}

/** "CVM_28296597000182_FIDC XYZ_3° TRIMESTRE.pdf" */
export function nomeRelatorioPadrao(cfg: Config, cnpj: string, nome: string) {
  return semInvalidos(preencher(cfg.nomes.relatorio, vars(cfg, cnpj, nome)))
}

/** "NIX_28296597000182_FIDC XYZ_3° TRIMESTRE.pdf" */
export function nomeNixPadrao(cfg: Config, cnpj: string, nome: string) {
  return semInvalidos(preencher(cfg.nomes.nix, vars(cfg, cnpj, nome)))
}

/** Pasta onde o pacote padronizado é montado: <base>\<raiz da administradora>\_Pacote 3T2026 */
export function pastaPacote(cfg: Config, adm: AdministradoraCfg) {
  const raiz = adm.pastas.raiz ?? adm.id
  return path.join(/*turbopackIgnore: true*/ resolverPasta(cfg, raiz), semInvalidos(preencher(cfg.nomes.pastaPacote, { rotulo: cfg.trimestre.rotulo })))
}
