import fs from "node:fs"
import path from "node:path"
import { listagemEmCache, listarPdfs, type ArquivoCvm } from "./arquivos"
import { resolverPasta, type AdministradoraCfg, type Config } from "./config"

/**
 * Conferência Publicados × Protocolos: todo PDF entregue precisa do protocolo do Fundos.NET na pasta de protocolos
 * (o que hoje se faz à mão: "Imprimir" → salvar PDF → 0.Protocolos).
 */

type Protocolo = { arquivo: string; digitos: string; palavras: Set<string> }

/** termos que não identificam o fundo */
const GENERICOS = new Set(
  "CVM FIDC FIC FIDCS FUNDO FUNDOS DE DO DA DOS DAS EM E INVESTIMENTO INVESTIMENTOS DIREITOS DIREITO CREDITORIOS CREDITORIO COTAS RL RESP RESPONSABILIDADE LIMITADA LTDA ILIMITADA NP NAO PADRONIZADO PADRONIZADOS SUB CLASSE UNICA TRIMESTRAL PDF".split(
    " "
  )
)

/** palavras significativas do nome (sem acento, pontuação, CNPJ, sufixo "(2)" e termos genéricos) */
export function palavrasDoNome(s: string) {
  return new Set(
    s
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/\.pdf$/i, "")
      .replace(/\(\d+\)/g, " ")
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, " ")
      .split(" ")
      .filter((w) => w && !/^\d{8,}$/.test(w) && !GENERICOS.has(w))
  )
}

/**
 * O nome do fundo no arquivo bate com o nome que o Fundos.NET tem para o CNPJ? (ao menos uma palavra
 * significativa em comum). Pega CNPJ trocado no nome do PDF antes de entregar o relatório no fundo errado.
 */
export function nomesConferem(nomeArquivo: string, nomeFnet: string) {
  // palavras curtas e algarismos romanos ("I", "II", "XP") não identificam o fundo
  const fortes = (s: Set<string>) => [...s].filter((w) => w.length > 2 && !/^[IVXL]+$/.test(w))
  const pa = palavrasDoNome(nomeArquivo)
  const pb = palavrasDoNome(nomeFnet.replace(/^[\d./-]+\s*-\s*/, ""))
  const a = fortes(pa)
  const b = fortes(pb)
  if (!a.length || !b.length) return true // sem como julgar: não acusa
  if (a.some((w) => b.includes(w))) return true
  // "KMRCAPITAL" × "KMR CAPITAL", "FAM CRED" × "FAMCRED": compara com os nomes colados
  const colA = [...pa].join("")
  const colB = [...pb].join("")
  if (a.some((w) => colB.includes(w)) || b.some((w) => colA.includes(w))) return true
  // "MAVERIK" × "MAVERICK": uma letra de diferença em palavras longas
  return a.some((x) => x.length >= 5 && b.some((y) => y.length >= 5 && distancia(x, y) <= 1))
}

function distancia(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return 2
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
  return d[a.length][b.length]
}

function listarProtocolos(pasta: string): Protocolo[] {
  return listagemEmCache(`protocolos|${pasta}`, () => {
    if (!fs.existsSync(pasta)) return []
    const saida: Protocolo[] = []
    for (const d of fs.readdirSync(pasta, { withFileTypes: true })) {
      const p = path.join(/*turbopackIgnore: true*/ pasta, d.name)
      if (d.isDirectory()) saida.push(...listarProtocolos(p))
      else if (/\.pdf$/i.test(d.name)) saida.push({ arquivo: p, digitos: d.name.replace(/\D/g, ""), palavras: palavrasDoNome(d.name) })
    }
    return saida
  })
}

const contido = (a: Set<string>, b: Set<string>) => a.size > 0 && [...a].every((w) => b.has(w))

export type ConferenciaProtocolos = {
  publicados: number
  comProtocolo: number
  /** publicados sem protocolo identificável (por CNPJ no nome ou nome do fundo) */
  faltando: ArquivoCvm[]
  /** todos os publicados (PDFs) */
  lista: ArquivoCvm[]
  /** publicado → caminho do arquivo de protocolo encontrado */
  protocoloDe: Map<ArquivoCvm, string>
}

export function conferirProtocolos(cfg: Config, adm: AdministradoraCfg): ConferenciaProtocolos | null {
  if (!adm.pastas.publicados || !adm.pastas.protocolos) return null
  return listagemEmCache(`conferencia|${adm.id}`, () => calcularConferencia(cfg, adm))
}

function calcularConferencia(cfg: Config, adm: AdministradoraCfg): ConferenciaProtocolos {
  if (!adm.pastas.publicados || !adm.pastas.protocolos) throw new Error("pastas de publicados/protocolos ausentes")
  const publicados = listarPdfs(resolverPasta(cfg, adm.pastas.publicados))
  const protocolos = listarProtocolos(resolverPasta(cfg, adm.pastas.protocolos))
  const temProtocolo = new Map<ArquivoCvm, string>()

  // 1) CNPJ no nome do protocolo (padrão atual: "<FUNDO>_<CNPJ>.pdf", "<CNPJ>.pdf", "<CNPJ>_Informes_...pdf").
  //    Havendo mais de um, prefere o que já está no nome padrão (começa pelo CNPJ).
  for (const a of publicados) {
    if (!a.cnpj) continue
    const achados = protocolos.filter((p) => p.digitos.includes(a.cnpj!))
    const melhor = achados.find((p) => path.basename(p.arquivo).startsWith(a.cnpj!)) ?? achados[0]
    if (melhor) temProtocolo.set(a, melhor.arquivo)
  }

  // 2) protocolos antigos sem CNPJ ("AVANTI FIDC.pdf"): compara as palavras significativas dos nomes.
  //    Primeiro igualdade exata; senão, um contido no outro. Só vale quando aponta para UM único publicado.
  const palavrasPub = new Map(publicados.map((a) => [a, palavrasDoNome(a.fundo)]))
  const iguais = (a: Set<string>, b: Set<string>) => a.size === b.size && contido(a, b)
  for (const p of protocolos) {
    if (publicados.some((a) => a.cnpj && p.digitos.includes(a.cnpj))) continue
    let candidatos = publicados.filter((a) => iguais(p.palavras, palavrasPub.get(a)!))
    // "Z5II FIDC" × "FIDC Z5 II": mesmas letras, espaçamento diferente
    const colado = (s: Set<string>) => [...s].join("")
    if (!candidatos.length) candidatos = publicados.filter((a) => colado(p.palavras) === colado(palavrasPub.get(a)!))
    if (!candidatos.length) candidatos = publicados.filter((a) => contido(p.palavras, palavrasPub.get(a)!) || contido(palavrasPub.get(a)!, p.palavras))
    if (candidatos.length === 1 && !temProtocolo.has(candidatos[0])) temProtocolo.set(candidatos[0], p.arquivo)
  }

  const faltando = publicados.filter((a) => !temProtocolo.has(a))
  return { publicados: publicados.length, comProtocolo: temProtocolo.size, faltando, lista: publicados, protocoloDe: temProtocolo }
}
