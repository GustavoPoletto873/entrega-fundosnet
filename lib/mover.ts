import fs from "node:fs"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { arquivosDaAdministradora, listagemEmCache, listarRelatorios } from "./arquivos"
import { DATA_DIR, expandirPastas, resolverPasta, type AdministradoraCfg, type Config } from "./config"
import { itensInternoEmCache } from "./interno"
import { existe, listar, nomeBase, relativoAoTrimestre } from "./vfs"

/*
 * Mover PDFs para a pasta certa (ou para a que a pessoa escolher), a partir do que o painel aponta:
 * fundo de outro cliente nosso, relatório achado fora da pasta, versão antiga repetida, PDF que não é para entregar.
 *
 * Os caminhos são relativos à pasta do trimestre, com "/" (o mesmo que o navegador usa no app publicado).
 * No computador quem move é o servidor (aqui); no publicado, o navegador (components/app/mover.tsx).
 * Destino só pode ser uma pasta configurada de algum cliente, ou uma das subpastas "de lado" ao lado do arquivo.
 * Nunca sobrescreve; cada lote fica registrado em data/movimentos.jsonl e pode ser desfeito.
 */

/** PDF que não deve ser entregue (fundo cancelado, de outro administrador, não é relatório): fica ao lado, fora da leitura. */
export const SUBPASTA_FORA = "_fora da entrega"
/** versão antiga de um relatório repetido */
export const SUBPASTA_SUBSTITUIDOS = "_substituídos"

export type PastaDestino = {
  /** relativa à pasta do trimestre, com "/" */
  caminho: string
  adm: string
  admNome: string
  papel: "envio" | "publicados" | "revisoes" | "nix"
  /** ex.: "a enviar (pdfs convertidos)" */
  rotulo: string
  existe: boolean
}

/** A pasta certa para um PDF, quando o app sabe qual é (ex.: a do cliente que a CVM mostra). */
export type DestinoSugerido = {
  caminho: string
  /** ex.: "Limine · a enviar (_CVM)" */
  rotulo: string
  /** algo a saber antes (ex.: o outro cliente já tem relatório deste fundo) */
  aviso?: string
  /** o destino já tem um relatório deste fundo: mover deixaria dois */
  conflito?: boolean
}

const barra = (p: string) => p.replace(/\\/g, "/")
const chave = (p: string) => barra(p).normalize("NFC").toLowerCase().replace(/\/+$/, "")

/** Pasta da config → relativa à pasta do trimestre (null se estiver fora dela). */
function relDaConfig(cfg: Config, p: string): string | null {
  return relativoAoTrimestre(resolverPasta(cfg, p), cfg.trimestre.pastaBase)
}

const PAPEL: Record<PastaDestino["papel"], (adm: AdministradoraCfg) => string> = {
  envio: (adm) => (adm.canais.includes("fundosnet") ? "a enviar" : "relatórios"),
  publicados: () => "Publicados",
  revisoes: () => "revisados",
  nix: () => "NIX",
}

/** Todas as pastas de relatório configuradas (de todos os clientes): para onde dá para mover. */
export function pastasDeDestino(cfg: Config): PastaDestino[] {
  return listagemEmCache("pastas-de-destino", () => {
    const out: PastaDestino[] = []
    const vistos = new Set<string>()
    for (const adm of cfg.administradoras) {
      const lista: [string, PastaDestino["papel"]][] = [
        ...expandirPastas(cfg, adm.pastas.origem).map((p) => [p, "envio"] as [string, PastaDestino["papel"]]),
        ...(adm.pastas.publicados ? [[adm.pastas.publicados, "publicados"] as [string, PastaDestino["papel"]]] : []),
        ...expandirPastas(cfg, adm.pastas.revisoes).map((p) => [p, "revisoes"] as [string, PastaDestino["papel"]]),
        ...expandirPastas(cfg, adm.pastas.nix).map((p) => [p, "nix"] as [string, PastaDestino["papel"]]),
      ]
      for (const [p, papel] of lista) {
        const caminho = relDaConfig(cfg, p)
        if (caminho === null || !caminho || vistos.has(chave(caminho))) continue
        vistos.add(chave(caminho))
        out.push({ caminho, adm: adm.id, admNome: adm.nome, papel, rotulo: `${PAPEL[papel](adm)} (${nomeBase(p)})`, existe: existe(resolverPasta(cfg, p)) })
      }
    }
    return out
  })
}

const RE_CNPJ = /(?<!\d)(\d{14}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})(?!\d)/g

/** CNPJs com protocolo salvo na pasta de protocolos do cliente (com subpastas). */
function cnpjsComProtocolo(cfg: Config, adm: AdministradoraCfg): Set<string> {
  if (!adm.pastas.protocolos) return new Set()
  const raiz = resolverPasta(cfg, adm.pastas.protocolos)
  return listagemEmCache(`cnpjs-protocolo|${raiz}`, () => {
    const s = new Set<string>()
    const visitar = (dir: string, nivel: number) => {
      if (nivel > 3 || !existe(dir)) return
      for (const d of listar(dir)) {
        if (d.dir) visitar(path.join(/*turbopackIgnore: true*/ dir, d.nome), nivel + 1)
        else if (/\.pdf$/i.test(d.nome)) for (const m of d.nome.matchAll(RE_CNPJ)) s.add(m[1].replace(/\D/g, ""))
      }
    }
    visitar(raiz, 0)
    return s
  })
}

/**
 * A pasta certa de um fundo no cliente `dono`: Publicados, se ele já entregou na CVM (protocolo na pasta ou no
 * quadro interno); senão a primeira pasta de envio/relatórios. Avisa se o dono já tem um relatório do fundo.
 */
export function pastaCerta(cfg: Config, dono: AdministradoraCfg, cnpj: string, nix = false): DestinoSugerido | null {
  const usaFnet = dono.canais.includes("fundosnet")
  if (nix) {
    const p = expandirPastas(cfg, dono.pastas.nix)[0]
    const caminho = p ? relDaConfig(cfg, p) : null
    return caminho ? { caminho, rotulo: `${dono.nome} · NIX (${nomeBase(p)})`, aviso: existe(resolverPasta(cfg, p)) ? undefined : `${dono.nome}: a pasta NIX ainda não existe — será criada` } : null
  }
  const entregue = usaFnet && (cnpjsComProtocolo(cfg, dono).has(cnpj) || !!itensInternoEmCache()?.some((i) => i.cnpj === cnpj && i.temProtocolo))
  const pasta = entregue && dono.pastas.publicados ? dono.pastas.publicados : expandirPastas(cfg, dono.pastas.origem)[0]
  const caminho = pasta ? relDaConfig(cfg, pasta) : null
  if (!pasta || !caminho) return null
  const tem = [...arquivosDaAdministradora(cfg, dono), ...(usaFnet && dono.pastas.publicados ? listarRelatorios(cfg, [dono.pastas.publicados]) : [])].find(
    (a) => a.cnpj === cnpj && !/^NIX[_\s-]/i.test(a.nome)
  )
  const onde = entregue ? "Publicados — já entregue na CVM" : usaFnet ? "a enviar" : "relatórios"
  return {
    caminho,
    rotulo: `${dono.nome} · ${onde} (${nomeBase(pasta)})`,
    conflito: !!tem || undefined,
    aviso: tem
      ? `${dono.nome} já tem relatório deste fundo (${tem.nome}): mover deixa dois`
      : existe(resolverPasta(cfg, pasta))
        ? undefined
        : `${dono.nome}: a pasta ainda não existe — será criada`,
  }
}

/* ── mover (no computador) ─────────────────────────────────────────── */

export type Movimento = { de: string; para: string }
export type ResultadoMover = {
  /** para desfazer */
  id: string
  movidos: { de: string; para: string }[]
  pulados: { de: string; motivo: string }[]
}

/** Caminho relativo limpo, com "/"; recusa absoluto, "..", nome vazio. */
function relSeguro(p: unknown): string {
  const s = barra(String(p ?? "")).replace(/^\/+|\/+$/g, "")
  const partes = s.split("/")
  if (!s || /^[a-z]:/i.test(s) || partes.some((x) => !x.trim() || x === "." || x === "..")) throw new Error(`Caminho inválido: ${String(p)}`)
  return s
}

const pai = (rel: string) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "")

/** Pastas configuradas de qualquer cliente, ou as subpastas "de lado" ao lado do próprio arquivo. */
export function destinoPermitido(cfg: Config, de: string, para: string, configuradas = new Set(pastasDeDestino(cfg).map((p) => chave(p.caminho)))) {
  const k = chave(para)
  return [SUBPASTA_FORA, SUBPASTA_SUBSTITUIDOS].some((s) => chave(`${pai(de)}/${s}`) === k) || configuradas.has(k)
}

const LOG = () => path.join(DATA_DIR, "movimentos.jsonl")

function registrar(linha: object) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true })
    fs.appendFileSync(LOG(), JSON.stringify({ quando: new Date().toISOString(), ...linha }) + "\n", "utf8")
  } catch {
    // o registro é ajuda para desfazer; não impede o movimento
  }
}

/** Move um arquivo (relativo) para uma pasta (relativa). null = movido; senão, o motivo de ter pulado. */
function moverUm(cfg: Config, de: string, para: string): string | null {
  const origem = resolverPasta(cfg, de)
  if (!fs.existsSync(origem)) return "não está mais nessa pasta"
  if (chave(pai(de)) === chave(para)) return "já está nessa pasta"
  const pastaDestino = resolverPasta(cfg, para)
  const destino = path.join(/*turbopackIgnore: true*/ pastaDestino, path.basename(origem))
  if (fs.existsSync(destino)) return "já existe um arquivo com esse nome lá"
  fs.mkdirSync(pastaDestino, { recursive: true })
  try {
    fs.renameSync(origem, destino)
  } catch {
    fs.copyFileSync(origem, destino, fs.constants.COPYFILE_EXCL)
    fs.unlinkSync(origem)
  }
  return null
}

/**
 * Move PDFs no Drive (no computador). Só para pastas permitidas (`destinoPermitido`); nunca sobrescreve —
 * se já houver arquivo com o mesmo nome no destino, pula e diz por quê.
 */
export function moverArquivos(cfg: Config, movimentos: Movimento[]): ResultadoMover {
  const r: ResultadoMover = { id: randomUUID().slice(0, 8), movidos: [], pulados: [] }
  const configuradas = new Set(pastasDeDestino(cfg).map((p) => chave(p.caminho)))
  for (const m of movimentos) {
    let de: string, para: string
    try {
      de = relSeguro(m.de)
      para = relSeguro(m.para)
    } catch (e) {
      r.pulados.push({ de: String(m.de), motivo: e instanceof Error ? e.message : String(e) })
      continue
    }
    const nome = de.split("/").pop()!
    if (!/\.pdf$/i.test(nome)) r.pulados.push({ de, motivo: "não é PDF" })
    else if (!destinoPermitido(cfg, de, para, configuradas)) r.pulados.push({ de, motivo: `destino não é uma pasta de relatórios configurada: ${para}` })
    else {
      const motivo = moverUm(cfg, de, para)
      if (motivo) r.pulados.push({ de, motivo })
      else r.movidos.push({ de, para: `${para}/${nome}` })
    }
  }
  if (r.movidos.length) registrar({ id: r.id, movidos: r.movidos })
  return r
}

/** Volta um lote movido (pelo id) para onde estava. Só o que ainda está no destino e não tem outro no lugar. */
export function desfazerMovimento(cfg: Config, id: string): ResultadoMover {
  let linhas: { id?: string; desfeito?: string; movidos?: { de: string; para: string }[] }[] = []
  try {
    linhas = fs
      .readFileSync(LOG(), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l))
  } catch {
    // sem registro
  }
  const lote = linhas.find((l) => l.id === id && l.movidos)
  if (!lote) throw new Error("Não achei esse movimento para desfazer")
  if (linhas.some((l) => l.desfeito === id)) throw new Error("Esse movimento já foi desfeito")
  const r: ResultadoMover = { id: randomUUID().slice(0, 8), movidos: [], pulados: [] }
  for (const m of lote.movidos!) {
    const motivo = moverUm(cfg, m.para, pai(m.de))
    if (motivo) r.pulados.push({ de: m.para, motivo })
    else r.movidos.push({ de: m.para, para: m.de })
  }
  registrar({ id: r.id, desfeito: id, movidos: r.movidos })
  return r
}
