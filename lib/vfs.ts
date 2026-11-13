import fs from "node:fs"
import path from "node:path"
import { AsyncLocalStorage } from "node:async_hooks"

/*
 * Leitura das pastas do Drive.
 *
 * No computador é o disco (G:\...). No app publicado (Vercel) o servidor não enxerga o Drive: quem lê é o
 * navegador de quem está usando, que manda um "retrato" das pastas (só nomes). `comRetrato` faz todo o
 * código de leitura (listar PDFs, conferir protocolos, montar o painel e os planos) enxergar esse retrato.
 */

export type EntradaDir = { nome: string; dir: boolean }

/** Retrato das pastas, relativo à pasta do trimestre (ex.: "ID/_Relatórios CVM/0.Publicados"). */
export type Retrato = {
  /** nome da pasta escolhida no navegador (deve ser a do trimestre, ex.: "3T2026") */
  raiz: string
  /** pasta relativa (com "/") → arquivos e subpastas diretas; pasta ausente = não existe */
  pastas: Record<string, { arquivos: string[]; subpastas: string[] }>
  geradoEm?: string
}

type Contexto = { retrato: Retrato; base: string }
const atual = new AsyncLocalStorage<Contexto>()

const barra = (p: string) => p.replace(/\\/g, "/")

/** Executa `fn` lendo as pastas do retrato (e não do disco). `base` = cfg.trimestre.pastaBase. */
export function comRetrato<T>(retrato: Retrato, base: string, fn: () => T): T {
  return atual.run({ retrato, base: barra(base).replace(/\/+$/, "") }, fn)
}

export function usandoRetrato() {
  return !!atual.getStore()
}

/** Caminho relativo à pasta do trimestre ("" = a própria), ou null se estiver fora dela. */
export function relativoAoTrimestre(caminho: string, base: string): string | null {
  const b = barra(base).replace(/\/+$/, "").toLowerCase()
  const c = barra(caminho).replace(/\/+$/, "")
  if (c.toLowerCase() === b) return ""
  if (!c.toLowerCase().startsWith(b + "/")) return null
  return c.slice(b.length + 1)
}

function noRetrato(ctx: Contexto, caminho: string): { rel: string | null; pasta: Retrato["pastas"][string] | undefined } {
  const rel = relativoAoTrimestre(caminho, ctx.base)
  if (rel === null) return { rel: null, pasta: undefined }
  return { rel, pasta: ctx.retrato.pastas[rel] }
}

export function existe(caminho: string): boolean {
  const ctx = atual.getStore()
  if (!ctx) return fs.existsSync(caminho)
  const { rel, pasta } = noRetrato(ctx, caminho)
  if (rel === null) return false
  if (pasta) return true
  // arquivo: o pai lista o nome
  const i = rel.lastIndexOf("/")
  const pai = ctx.retrato.pastas[i < 0 ? "" : rel.slice(0, i)]
  return !!pai?.arquivos.includes(i < 0 ? rel : rel.slice(i + 1))
}

/** Conteúdo direto de uma pasta (vazio se não existir). */
export function listar(caminho: string): EntradaDir[] {
  const ctx = atual.getStore()
  if (!ctx) {
    if (!fs.existsSync(caminho)) return []
    return fs.readdirSync(caminho, { withFileTypes: true }).flatMap((d) => (d.isFile() || d.isDirectory() ? [{ nome: d.name, dir: d.isDirectory() }] : []))
  }
  const { pasta } = noRetrato(ctx, caminho)
  if (!pasta) return []
  return [...pasta.subpastas.map((nome) => ({ nome, dir: true })), ...pasta.arquivos.map((nome) => ({ nome, dir: false }))]
}

/** Tamanho em bytes (0 no retrato: o navegador confere o tamanho ao ler o arquivo). */
export function tamanho(caminho: string): number {
  if (atual.getStore()) return 0
  return fs.statSync(caminho).size
}

/** Último trecho do caminho, aceitando "\" e "/" (caminhos do Drive vindos da config usam "\"). */
export function nomeBase(caminho: string) {
  return barra(caminho).replace(/\/+$/, "").split("/").pop() ?? caminho
}

/** Junta pasta + nome no estilo do caminho da pasta. */
export function juntar(pasta: string, nome: string) {
  return path.join(/*turbopackIgnore: true*/ pasta, nome)
}
