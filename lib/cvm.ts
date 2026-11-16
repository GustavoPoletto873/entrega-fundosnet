import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { unzipSync } from "fflate"
import { DATA_DIR } from "./config"
import { naVercel } from "./rede"
import { emSegundoPlano, rodandoEmSegundoPlano } from "./segundo-plano"

/*
 * Cadastro oficial de fundos e classes da CVM (dados abertos, atualizado todo dia de madrugada):
 * https://dados.cvm.gov.br/dataset/fi-cad — "registro_fundo_classe.zip" (~7 MB).
 * Baixamos o arquivo inteiro e cruzamos aqui: nenhum CNPJ nosso sai daqui para consulta.
 *
 * Fundo (registro_fundo.csv) traz administrador e gestor; classe (registro_classe.csv) aponta para o fundo
 * — depois da RCVM 175 muitos FIDCs entregam pelo CNPJ da classe, então os dois entram no índice.
 */

export const URL_CADASTRO_CVM = "https://dados.cvm.gov.br/dados/FI/CAD/DADOS/registro_fundo_classe.zip"

export type Participante = { cnpj: string; nome: string }

export type RegistroCvm = {
  cnpj: string
  nome: string
  nivel: "fundo" | "classe"
  /** ex.: "FIDC", "Classes de Cotas de Fundos FIDC" */
  tipo: string
  /** ex.: "Em Funcionamento Normal", "Em Liquidação", "Cancelado" */
  situacao: string
  /** início da situação atual (aaaa-mm-dd) — para "Cancelado", a data do cancelamento */
  desde: string
  administrador: Participante
  gestor: Participante | null
}

export type CadastroCvm = {
  porCnpj: Map<string, RegistroCvm[]>
  /** quando a CVM publicou o arquivo (Last-Modified) */
  publicadoEm?: string
  baixadoEm: string
  /** o download falhou e esta é a última cópia boa */
  copiaAntiga?: boolean
}

/** O arquivo da CVM muda uma vez por dia: relê a cada 6 h. */
const TTL_MS = 6 * 3600_000
/** Se a CVM estiver fora do ar, uma cópia de até 7 dias ainda serve (com aviso). */
const COPIA_MAX_MS = 7 * 24 * 3600_000

const g = globalThis as unknown as { __cadastroCvm?: { cad?: CadastroCvm; quando: number; erro?: string; promessa?: Promise<CadastroCvm> } }

function pastaCache() {
  // na Vercel só /tmp é gravável (e some quando a instância morre — tudo bem, é só cache)
  return naVercel() ? path.join(os.tmpdir(), "entrega-cvm") : path.join(DATA_DIR, "cvm")
}

const soDigitos14 = (s: string) => s.replace(/\D/g, "").padStart(14, "0")

/** Lê o zip da CVM e monta o índice CNPJ → registros. */
export function lerCadastroCvm(zip: Uint8Array): Map<string, RegistroCvm[]> {
  const arquivos = unzipSync(zip, { filter: (f) => /registro_(fundo|classe)\.csv$/i.test(f.name) })
  const texto = (nome: string) => {
    const k = Object.keys(arquivos).find((n) => n.toLowerCase().endsWith(nome))
    if (!k) throw new Error(`O zip da CVM veio sem ${nome} — o formato do cadastro mudou`)
    return new TextDecoder("latin1").decode(arquivos[k])
  }
  function* linhas(csv: string) {
    const ls = csv.split(/\r?\n/)
    const cab = ls[0].split(";")
    const col = (n: string) => {
      const i = cab.indexOf(n)
      if (i < 0) throw new Error(`Cadastro da CVM sem a coluna ${n} — o formato mudou`)
      return i
    }
    yield col
    for (let i = 1; i < ls.length; i++) if (ls[i]) yield ls[i].split(";")
  }

  // participantes repetem milhares de vezes: um objeto por CNPJ
  const pessoas = new Map<string, Participante>()
  const pessoa = (cnpj: string, nome: string): Participante | null => {
    if (!cnpj.trim()) return null
    const c = soDigitos14(cnpj)
    let p = pessoas.get(c)
    if (!p) pessoas.set(c, (p = { cnpj: c, nome: nome.trim() }))
    return p
  }

  const porCnpj = new Map<string, RegistroCvm[]>()
  const add = (r: RegistroCvm) => {
    const l = porCnpj.get(r.cnpj)
    if (l) l.push(r)
    else porCnpj.set(r.cnpj, [r])
  }

  const fundos = new Map<string, { administrador: Participante; gestor: Participante | null }>()
  const itF = linhas(texto("registro_fundo.csv"))
  const cf = itF.next().value as (n: string) => number
  const [fId, fCnpj, fTipo, fNome, fSit, fDesde, fCnpjAdm, fAdm, fCnpjGes, fGes] = [
    "ID_Registro_Fundo",
    "CNPJ_Fundo",
    "Tipo_Fundo",
    "Denominacao_Social",
    "Situacao",
    "Data_Inicio_Situacao",
    "CNPJ_Administrador",
    "Administrador",
    "CPF_CNPJ_Gestor",
    "Gestor",
  ].map(cf)
  for (const v of itF as Generator<string[]>) {
    const administrador = pessoa(v[fCnpjAdm], v[fAdm]) ?? { cnpj: "", nome: "(sem administrador)" }
    const gestor = pessoa(v[fCnpjGes] ?? "", v[fGes] ?? "")
    fundos.set(v[fId], { administrador, gestor })
    add({ cnpj: soDigitos14(v[fCnpj]), nome: v[fNome].trim(), nivel: "fundo", tipo: v[fTipo], situacao: v[fSit], desde: v[fDesde], administrador, gestor })
  }

  const itC = linhas(texto("registro_classe.csv"))
  const cc = itC.next().value as (n: string) => number
  const [cId, cCnpj, cTipo, cNome, cSit, cDesde] = ["ID_Registro_Fundo", "CNPJ_Classe", "Tipo_Classe", "Denominacao_Social", "Situacao", "Data_Inicio_Situacao"].map(cc)
  for (const v of itC as Generator<string[]>) {
    const f = fundos.get(v[cId])
    if (!f || !v[cCnpj]) continue
    const cnpj = soDigitos14(v[cCnpj])
    // classe única com o mesmo CNPJ do fundo: o registro do fundo já basta
    if (porCnpj.get(cnpj)?.some((r) => r.nivel === "fundo" && r.administrador === f.administrador)) continue
    add({ cnpj, nome: v[cNome].trim(), nivel: "classe", tipo: v[cTipo], situacao: v[cSit], desde: v[cDesde], administrador: f.administrador, gestor: f.gestor })
  }
  return porCnpj
}

type Meta = { publicadoEm?: string; baixadoEm: string }

function lerCopiaLocal(): { zip: Uint8Array; meta: Meta; idadeMs: number } | null {
  try {
    const dir = pastaCache()
    const meta = JSON.parse(fs.readFileSync(path.join(dir, "registro_fundo_classe.json"), "utf8")) as Meta
    const zip = fs.readFileSync(path.join(dir, "registro_fundo_classe.zip"))
    return { zip: new Uint8Array(zip), meta, idadeMs: Date.now() - new Date(meta.baixadoEm).getTime() }
  } catch {
    return null
  }
}

function gravarCopiaLocal(zip: Uint8Array, meta: Meta) {
  try {
    const dir = pastaCache()
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, "registro_fundo_classe.zip"), zip)
    fs.writeFileSync(path.join(dir, "registro_fundo_classe.json"), JSON.stringify(meta))
  } catch {
    /* cache é opcional */
  }
}

async function baixar(): Promise<CadastroCvm> {
  // cópia local recente (reinício do servidor, outra instância na Vercel): evita baixar de novo
  const local = lerCopiaLocal()
  if (local && local.idadeMs < TTL_MS) return { porCnpj: lerCadastroCvm(local.zip), ...local.meta }
  try {
    const r = await fetch(URL_CADASTRO_CVM, { signal: AbortSignal.timeout(90_000) })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    const zip = new Uint8Array(await r.arrayBuffer())
    const porCnpj = lerCadastroCvm(zip)
    const ultima = r.headers.get("last-modified")
    const meta: Meta = { baixadoEm: new Date().toISOString(), publicadoEm: ultima ? new Date(ultima).toISOString() : undefined }
    gravarCopiaLocal(zip, meta)
    return { porCnpj, ...meta }
  } catch (e) {
    if (local && local.idadeMs < COPIA_MAX_MS) return { porCnpj: lerCadastroCvm(local.zip), ...local.meta, copiaAntiga: true }
    const causa = (e as { cause?: { code?: string } })?.cause?.code
    throw new Error(`Não foi possível baixar o cadastro da CVM (${e instanceof Error ? e.message : String(e)}${causa ? `: ${causa}` : ""})`)
  }
}

/** Cadastro da CVM (espera o download, se preciso). Uma leitura por vez; erro na releitura mantém a última boa. */
export async function cadastroCvm(forcar = false): Promise<CadastroCvm> {
  const c = (g.__cadastroCvm ??= { quando: 0 })
  if (c.cad && !forcar && Date.now() - c.quando < TTL_MS) return c.cad
  c.promessa ??= baixar()
    .then((cad) => {
      Object.assign(c, { cad, quando: Date.now(), erro: undefined })
      return cad
    })
    .catch((e) => {
      c.erro = e instanceof Error ? e.message : String(e)
      // tenta de novo daqui a pouco, não a cada pedido
      c.quando = Date.now() - TTL_MS + 60_000
      if (c.cad) return c.cad
      throw e
    })
    .finally(() => {
      c.promessa = undefined
    })
  return c.promessa
}

/** Para o painel: nunca espera. Devolve o que já tem e baixa em segundo plano quando falta ou envelheceu. */
export function cadastroCvmAgora(): { cad: CadastroCvm | null; carregando: boolean; erro?: string } {
  const c = g.__cadastroCvm
  // depois de uma falha, `quando` segura a próxima tentativa por 1 min (não baixa a cada atualização do painel)
  if (!c || Date.now() - c.quando >= TTL_MS) emSegundoPlano("cadastro-cvm", () => cadastroCvm().then(() => {}))
  return { cad: c?.cad ?? null, carregando: rodandoEmSegundoPlano("cadastro-cvm") || !!c?.promessa, erro: c?.cad ? undefined : c?.erro }
}

/** "VORTX DISTRIBUIDORA DE TITULOS E VALORES MOBILIARIOS LTDA." → "VORTX DTVM LTDA." */
export function nomeCurtoCvm(nome: string) {
  return nome
    .replace(/\s+/g, " ")
    .replace(/DISTRIBUIDORA DE T[IÍ]TULOS E VALORES MOBILI[AÁ]RIOS/i, "DTVM")
    .replace(/CORRETORA DE T[IÍ]TULOS E VALORES MOBILI[AÁ]RIOS/i, "CTVM")
    .replace(/CORRETORA DE C[AÂ]MBIO,? T[IÍ]TULOS E VALORES MOBILI[AÁ]RIOS/i, "CCTVM")
    .replace(/GEST[AÃ]O DE RECURSOS/i, "Gestão")
    .trim()
}
