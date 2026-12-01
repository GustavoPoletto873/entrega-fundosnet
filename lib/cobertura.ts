import fs from "node:fs"
import path from "node:path"
import { acharPdfComCnpj, arquivosDaAdministradora, listarRelatorios, parseNomeArquivo, pareceRelatorio } from "./arquivos"
import { expandirPastas, resolverPasta, type AdministradoraCfg, type Config } from "./config"
import { conferidorDoPainel } from "./conferencia"
import { itensInternoEmCache, type ItemInterno } from "./interno"
import { existe, listar, relativoAoTrimestre, usandoRetrato } from "./vfs"

/*
 * Monday × pasta: todo fundo que o quadro interno lista para o cliente precisa de um relatório onde o app lê
 * (Publicados, pasta de envio ou de relatórios). Quando falta, procura o PDF pelo CNPJ nas pastas de relatórios
 * do cliente (rascunhos revisados, subpastas esquecidas, raiz) e diz para onde copiar. Fundo que na CVM é de
 * outro administrador não é cobrado (é transferência ou item no cliente errado).
 */

export type FaltaCobertura = {
  cnpj: string
  /** nome do item no Monday */
  nome: string
  situacao: "achado" | "outro" | "sem-relatorio"
  /** achado: PDF encontrado (relativo à pasta do trimestre, com "/") e pasta para onde copiar */
  origem?: string
  destino?: string
  /** publicados = já entregue na CVM (tem protocolo); envio = ainda não entregue; relatorios = quem não usa o Fundos.NET */
  para?: "publicados" | "envio" | "relatorios"
  /** outro: o que a CVM diz (ex.: "Administrado: DILLON S/A DTVM") */
  motivo?: string
}

export type CoberturaPainel = {
  /** fundos do cliente no quadro interno (com CNPJ) */
  itens: number
  comRelatorio: number
  faltando: FaltaCobertura[]
}

/** pastas que não são de relatório (protocolos, versões antigas, o que foi tirado da entrega) ficam fora da busca */
const FORA_DA_BUSCA = /protocolo|substitu|lixo|backup|fora da entrega/i

/**
 * Onde procurar relatórios do cliente: `pastas.busca`, mais a pasta "de relatórios" acima de cada pasta
 * configurada (ex.: "ID\_Relatórios CVM" acima de "ID\_Relatórios CVM\RESTANTES"), sem subir até a raiz do
 * cliente — ela tem milhares de PDFs de lastro.
 */
export function pastasDeBusca(cfg: Config, adm: AdministradoraCfg): string[] {
  const raiz = (adm.pastas.raiz ?? "").toLowerCase()
  const raizes = new Set<string>(adm.pastas.busca ?? [])
  const configuradas = [...adm.pastas.origem, ...(adm.pastas.revisoes ?? []), ...(adm.pastas.publicados ? [adm.pastas.publicados] : [])]
  for (const p of configuradas) {
    let atual = p.replace(/[\\/][^\\/]*\*[^\\/]*$/, "")
    let escolhida = atual
    for (let i = 0; i < 2; i++) {
      const pai = atual.replace(/[\\/][^\\/]*$/, "")
      if (pai === atual || !pai || pai.toLowerCase() === raiz) break
      if (/relat|cvm/i.test(pai.split(/[\\/]/).pop() ?? "")) escolhida = pai
      atual = pai
    }
    raizes.add(escolhida)
  }
  // tira as que estão dentro de outra
  const lista = [...raizes]
  return lista.filter((r) => !lista.some((o) => o !== r && r.toLowerCase().startsWith(o.toLowerCase() + "\\")))
}

/** CNPJ → PDFs (caminho completo) encontrados nas pastas de busca. */
function indice(cfg: Config, adm: AdministradoraCfg): Map<string, string[]> {
  const m = new Map<string, string[]>()
  const visitar = (dir: string, nivel: number) => {
    if (nivel > 5 || !existe(dir)) return
    for (const d of listar(dir)) {
      const p = path.join(/*turbopackIgnore: true*/ dir, d.nome)
      if (d.dir) {
        if (!FORA_DA_BUSCA.test(d.nome)) visitar(p, nivel + 1)
        continue
      }
      if (!/\.pdf$/i.test(d.nome) || /^NIX[_\s-]/i.test(d.nome)) continue
      const { cnpj } = parseNomeArquivo(d.nome)
      if (!cnpj || !pareceRelatorio(d.nome, cnpj)) continue
      m.set(cnpj, [...(m.get(cnpj) ?? []), p])
    }
  }
  for (const r of pastasDeBusca(cfg, adm)) visitar(resolverPasta(cfg, r), 0)
  return m
}

// no computador a varredura do Drive é lenta: guarda por 2 min (no publicado o retrato já está em memória)
const g = globalThis as unknown as { __indiceCobertura?: Map<string, { quando: number; m: Map<string, string[]> }> }
const cacheIndice = (g.__indiceCobertura ??= new Map())
const TTL_MS = 120_000

function indiceEmCache(cfg: Config, adm: AdministradoraCfg) {
  if (usandoRetrato()) return indice(cfg, adm)
  const c = cacheIndice.get(adm.id)
  if (c && Date.now() - c.quando < TTL_MS) return c.m
  const m = indice(cfg, adm)
  cacheIndice.set(adm.id, { quando: Date.now(), m })
  return m
}

/** Depois de copiar: a próxima leitura procura de novo. */
export function invalidarCobertura(admId?: string) {
  if (admId) cacheIndice.delete(admId)
  else cacheIndice.clear()
}

/** Prefere o PDF de pasta "revisada/alterada" e, entre iguais, o caminho mais curto. */
function melhor(caminhos: string[]) {
  const peso = (c: string) => (/alterad|revisad|conclu/i.test(c) ? 0 : 1)
  return [...caminhos].sort((a, b) => peso(a) - peso(b) || a.length - b.length)[0]
}

/** Cobertura do cliente; null quando não se aplica ou o quadro interno ainda não foi lido. */
export function coberturaDe(cfg: Config, adm: AdministradoraCfg, itensInterno: ItemInterno[] | null = itensInternoEmCache()): CoberturaPainel | null {
  if (!adm.clienteInterno || !cfg.monday.interno || !itensInterno) return null
  const cliente = adm.clienteInterno.toUpperCase()
  const itens = itensInterno.filter((i) => i.cliente === cliente && i.cnpj) as (ItemInterno & { cnpj: string })[]
  const usaFnet = adm.canais.includes("fundosnet")

  const conhecidos = new Set<string>()
  for (const a of arquivosDaAdministradora(cfg, adm)) if (a.cnpj) conhecidos.add(a.cnpj)
  if (usaFnet && adm.pastas.publicados) for (const a of listarRelatorios(cfg, [adm.pastas.publicados])) if (a.cnpj) conhecidos.add(a.cnpj)
  for (const a of listarRelatorios(cfg, adm.pastas.nix)) if (a.cnpj && !/^NIX[_\s-]/i.test(a.nome)) conhecidos.add(a.cnpj)

  const semRelatorio = itens.filter((i) => !conhecidos.has(i.cnpj))
  if (!semRelatorio.length) return { itens: itens.length, comRelatorio: itens.length, faltando: [] }

  const conf = conferidorDoPainel(cfg, adm)
  const veredicto = conf?.estado === "pronto" ? conf.veredicto : null
  const idx = indiceEmCache(cfg, adm)
  const pastaProt = usaFnet && adm.pastas.protocolos ? resolverPasta(cfg, adm.pastas.protocolos) : null
  const rel = (c: string) => relativoAoTrimestre(c, cfg.trimestre.pastaBase) ?? c
  const pastaEnvio = expandirPastas(cfg, adm.pastas.origem)[0]

  const faltando: FaltaCobertura[] = semRelatorio.map((i) => {
    const v = veredicto?.(i.cnpj)
    if (v && !v.ok && v.tipo && v.tipo !== "monday") return { cnpj: i.cnpj, nome: i.nome, situacao: "outro", motivo: v.curto ?? v.motivos[0] }
    const achados = idx.get(i.cnpj)
    if (!achados?.length) return { cnpj: i.cnpj, nome: i.nome, situacao: "sem-relatorio" }
    // protocolo (no Monday ou na pasta) = já entregue na CVM: vai para Publicados; senão, para a pasta de envio
    const entregue = i.temProtocolo || (!!pastaProt && !!acharPdfComCnpj(pastaProt, i.cnpj))
    const para: FaltaCobertura["para"] = !usaFnet ? "relatorios" : entregue && adm.pastas.publicados ? "publicados" : "envio"
    const destino = para === "publicados" ? adm.pastas.publicados! : pastaEnvio
    return { cnpj: i.cnpj, nome: i.nome, situacao: "achado", origem: rel(melhor(achados)), destino: rel(resolverPasta(cfg, destino)), para }
  })
  return { itens: itens.length, comRelatorio: itens.length - semRelatorio.length, faltando }
}

/**
 * Copia (no computador) os PDFs achados para a pasta certa. Só copia o que a própria cobertura indicou —
 * não aceita caminho qualquer. Nunca sobrescreve. Devolve quantos copiou e os que já estavam lá.
 */
export function copiarAchados(cfg: Config, adm: AdministradoraCfg, cnpjs?: string[]) {
  invalidarCobertura(adm.id)
  const c = coberturaDe(cfg, adm)
  if (!c) throw new Error("Quadro interno ainda não lido — tente de novo em instantes")
  const alvo = c.faltando.filter((f) => f.situacao === "achado" && (!cnpjs || cnpjs.includes(f.cnpj)))
  let copiados = 0
  const jaExistiam: string[] = []
  for (const f of alvo) {
    const origem = resolverPasta(cfg, f.origem!)
    const destino = path.join(/*turbopackIgnore: true*/ resolverPasta(cfg, f.destino!), path.basename(origem))
    if (fs.existsSync(destino)) {
      jaExistiam.push(path.basename(origem))
      continue
    }
    fs.mkdirSync(path.dirname(destino), { recursive: true })
    fs.copyFileSync(origem, destino, fs.constants.COPYFILE_EXCL)
    copiados++
  }
  invalidarCobertura(adm.id)
  return { copiados, jaExistiam }
}
