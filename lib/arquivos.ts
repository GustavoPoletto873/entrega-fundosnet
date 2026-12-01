import fs from "node:fs"
import path from "node:path"
import { existe, listar, nomeBase, tamanho } from "./vfs"
import { AsyncLocalStorage } from "node:async_hooks"
import { expandirPastas, resolverPasta, type AdministradoraCfg, type Config } from "./config"

export { expandirPastas }

export type ArquivoCvm = {
  arquivo: string
  nome: string
  /** subpasta de origem (ex.: "PARTE 1") — útil para agrupar zips */
  grupo: string
  /** nome do fundo extraído do arquivo (sem prefixo CVM_ e sem CNPJ) */
  fundo: string
  /** 14 dígitos, ou null quando o nome do arquivo não traz CNPJ */
  cnpj: string | null
  tamanho: number
}

/**
 * Padrões vistos nas pastas:
 *   CVM_FIDC STAL_47465008000197.pdf
 *   PARATII FIDC RESP LTDA_55328569000172.pdf                      (sem prefixo CVM_)
 *   FKP FIDC__61601122000128.pdf                                     (underscore duplo)
 *   CVM_EDANBANK III FIDC_55159493000107_1.pdf                       (sufixo após o CNPJ)
 *   BANMINAS FUNDO ..._35823530000114_TRIMESTRAL_CVM.pdf             (Limine)
 *   CVM_FUNDO DE INVESTIMENTO EM DIREITOS CREDITORIOS HENDRIKSEN.pdf (sem CNPJ → revisão manual)
 */
export function parseNomeArquivo(nome: string): Pick<ArquivoCvm, "fundo" | "cnpj"> {
  const base = nome.replace(/\.[^.]+$/, "")
  const re = /(?<!\d)(\d{14}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})(?!\d)/g
  let ultimo: RegExpExecArray | null = null
  for (let m = re.exec(base); m; m = re.exec(base)) ultimo = m
  const limpar = (s: string) =>
    s
      .replace(/^(CVM|NIX)[_\s-]+/i, "")
      .replace(/[_\s-]+$/g, "")
      .replace(/_/g, " ")
      .replace(/\s+/g, " ")
      .trim()
  if (ultimo) return { fundo: limpar(base.slice(0, ultimo.index)) || limpar(base), cnpj: ultimo[1].replace(/\D/g, "") }
  return { fundo: limpar(base), cnpj: null }
}

/*
 * Listar pastas no Google Drive é lento. O painel monta vários cálculos sobre as mesmas pastas a cada
 * atualização: `comCacheDeListagem` faz cada pasta ser lida uma única vez dentro daquela requisição.
 * Fora dele (envios, CLI) a leitura é sempre do estado atual.
 */
const cacheListagem = new AsyncLocalStorage<Map<string, unknown>>()

export function comCacheDeListagem<T>(fn: () => T): T {
  return cacheListagem.run(new Map(), fn)
}

export function listagemEmCache<T>(chave: string, ler: () => T): T {
  const m = cacheListagem.getStore()
  if (!m) return ler()
  if (!m.has(chave)) m.set(chave, ler())
  return m.get(chave) as T
}

/**
 * PDF que não traz CNPJ nem parece relatório (boleto, escritura, carteira...) não é tratado como relatório:
 * fica fora das contagens e das pendências em vez de travar o envio.
 */
export function pareceRelatorio(nome: string, cnpj: string | null) {
  return !!cnpj || /^(CVM|NIX)[_\s-]|FIDC|FUNDO|\bFIC\b|FIAGRO|TRIMESTRAL|INFORME/i.test(nome)
}

/** Lista PDFs de uma pasta (não recursivo) com fundo/CNPJ extraídos do nome. O tamanho é lido só se for usado. */
export function listarPdfs(pasta: string, grupo = nomeBase(pasta)): ArquivoCvm[] {
  return listagemEmCache(`pdfs|${pasta}|${grupo}`, () => {
    if (!existe(pasta)) return []
    return listar(pasta)
      .filter((d) => !d.dir && /\.pdf$/i.test(d.nome) && pareceRelatorio(d.nome, parseNomeArquivo(d.nome).cnpj))
      .map((d) => {
        const arquivo = path.join(/*turbopackIgnore: true*/ pasta, d.nome)
        const item = { arquivo, nome: d.nome, grupo, ...parseNomeArquivo(d.nome) } as ArquivoCvm
        let tam: number | undefined
        Object.defineProperty(item, "tamanho", { get: () => (tam ??= tamanho(arquivo)), enumerable: true })
        return item
      })
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"))
  })
}

/** Nome sem extensão e sem o sufixo de cópia ("_1", " (2)", " - Copia"). */
const nomeSemCopia = (nome: string) =>
  nome
    .replace(/\.[^.]+$/, "")
    .replace(/(\s*-\s*c[oó]pia(\s*\(\d+\))?|\s*\(\d+\)|_\d{1,2})$/i, "")
    .trim()
    .toLowerCase()

/**
 * O mesmo relatório gerado duas vezes (mesmo nome, só com "_1"/" (2)" no fim — e mesmo tamanho, quando dá
 * para saber) conta uma vez só: fica o sem sufixo. PDFs com nomes diferentes para o mesmo CNPJ continuam
 * repetidos (alguém precisa escolher).
 */
export function semCopias(lista: ArquivoCvm[]): ArquivoCvm[] {
  const porCnpj = new Map<string, ArquivoCvm[]>()
  for (const a of lista) if (a.cnpj) porCnpj.set(a.cnpj, [...(porCnpj.get(a.cnpj) ?? []), a])
  const fora = new Set<ArquivoCvm>()
  for (const grupo of porCnpj.values()) {
    if (grupo.length < 2) continue
    const base = nomeSemCopia(grupo[0].nome)
    if (!grupo.every((a) => nomeSemCopia(a.nome) === base)) continue
    const tamanhos = grupo.map((a) => a.tamanho)
    if (tamanhos.every((t) => t > 0) && new Set(tamanhos).size > 1) continue
    const fica = grupo.find((a) => a.nome.replace(/\.[^.]+$/, "").trim().toLowerCase() === base) ?? grupo[0]
    for (const a of grupo) if (a !== fica) fora.add(a)
  }
  return fora.size ? lista.filter((a) => !fora.has(a)) : lista
}

/** PDFs das pastas informadas (curingas expandidos), sem cópias do mesmo relatório. */
export function listarRelatorios(cfg: Config, pastas: string[] | undefined): ArquivoCvm[] {
  return semCopias(expandirPastas(cfg, pastas).flatMap((p) => listarPdfs(resolverPasta(cfg, p))))
}

/**
 * Relatórios da administradora: as pastas de origem (ou as informadas). Uma versão em `pastas.revisoes`
 * substitui a da origem do mesmo CNPJ (relatório refeito depois do envio) e entra mesmo se a origem não tiver.
 */
export function arquivosDaAdministradora(cfg: Config, adm: AdministradoraCfg, pastas?: string[]): ArquivoCvm[] {
  const base = listarRelatorios(cfg, pastas ?? adm.pastas.origem)
  if (pastas || !adm.pastas.revisoes?.length) return base
  const revisoes = listarRelatorios(cfg, adm.pastas.revisoes).filter((a) => !/^NIX[_\s-]/i.test(a.nome))
  if (!revisoes.length) return base
  const revistos = new Set(revisoes.map((a) => a.cnpj).filter(Boolean))
  return [...base.filter((a) => !(a.cnpj && revistos.has(a.cnpj))), ...revisoes]
}

/** Relatórios NIX da administradora (curingas expandidos, sem cópias). */
export function nixDaAdministradora(cfg: Config, adm: AdministradoraCfg): ArquivoCvm[] {
  return listarRelatorios(cfg, adm.pastas.nix)
}

/** Filtro por nome ou CNPJ (com ou sem pontuação). */
export function filtrarArquivos(lista: ArquivoCvm[], filtro?: string) {
  if (!filtro) return lista
  const f = filtro.toLowerCase().replace(/[./-]/g, "")
  return lista.filter((a) => a.nome.toLowerCase().includes(filtro.toLowerCase()) || (a.cnpj ?? "").includes(f))
}

/** CNPJs que aparecem em mais de um PDF da lista (não dá para saber qual entregar). */
export function cnpjsRepetidos(lista: ArquivoCvm[]) {
  const n = new Map<string, number>()
  for (const a of lista) if (a.cnpj) n.set(a.cnpj, (n.get(a.cnpj) ?? 0) + 1)
  return new Set([...n].filter(([, q]) => q > 1).map(([c]) => c))
}

/** Move um arquivo para a pasta destino sem sobrescrever (acrescenta " (2)", " (3)"...). */
export function moverSemSobrescrever(origem: string, pastaDestino: string, novoNome?: string): string {
  fs.mkdirSync(pastaDestino, { recursive: true })
  const nome = novoNome ?? path.basename(origem)
  const ext = path.extname(nome)
  const base = nome.slice(0, nome.length - ext.length)
  // caminhos do Drive escolhidos em tempo de execução — não são arquivos do projeto para o bundler rastrear
  let destino = path.join(/*turbopackIgnore: true*/ pastaDestino, nome)
  for (let i = 2; fs.existsSync(destino); i++) destino = path.join(/*turbopackIgnore: true*/ pastaDestino, `${base} (${i})${ext}`)
  try {
    fs.renameSync(origem, destino)
  } catch {
    fs.copyFileSync(origem, destino)
    fs.unlinkSync(origem)
  }
  return destino
}

/** Caminho livre para gravar um arquivo novo (não sobrescreve). */
export function caminhoLivre(pasta: string, nome: string): string {
  fs.mkdirSync(pasta, { recursive: true })
  const ext = path.extname(nome)
  const base = nome.slice(0, nome.length - ext.length)
  let destino = path.join(/*turbopackIgnore: true*/ pasta, nome)
  for (let i = 2; fs.existsSync(destino); i++) destino = path.join(/*turbopackIgnore: true*/ pasta, `${base} (${i})${ext}`)
  return destino
}

/** Procura (recursivamente) um PDF cujo nome contém o CNPJ. Usado para não duplicar protocolos. */
export function acharPdfComCnpj(pasta: string, cnpj: string): string | null {
  if (!existe(pasta)) return null
  for (const d of listar(pasta)) {
    const p = path.join(/*turbopackIgnore: true*/ pasta, d.nome)
    if (!d.dir && /\.pdf$/i.test(d.nome) && d.nome.replace(/\D/g, "").includes(cnpj)) return p
    if (d.dir) {
      const sub = acharPdfComCnpj(p, cnpj)
      if (sub) return sub
    }
  }
  return null
}

/** Remove caracteres inválidos em nomes de arquivo do Windows. */
export function nomeSeguro(s: string) {
  return s
    .replace(/[/\\]/g, "-")
    .replace(/[<>:"|?*\u0000-\u001f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
}
