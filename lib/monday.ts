import fs from "node:fs"
import path from "node:path"
// comum (sem Playwright): este módulo é usado pelo painel, que também roda na Vercel
import { soDigitos, formatarCnpj } from "./fundosnet/comum"
import { listarPdfs, type ArquivoCvm } from "./arquivos"
import { grupoMonday, pastasMonday, resolverPasta, type AdministradoraCfg, type Config } from "./config"
import type { Job } from "./jobs"
import { loadSecrets } from "./secrets"
import { criarZip } from "./zip"

const API = "https://api.monday.com/v2"
const API_FILE = "https://api.monday.com/v2/file"
const API_VERSION = "2024-10"

export type ItemMonday = {
  id: string
  name: string
  cnpj: string | null
  /** nomes dos arquivos já anexados na coluna de arquivo configurada */
  arquivos: string[]
}

export class MondayClient {
  constructor(private token: string) {}

  static doEnv() {
    const t = loadSecrets().raw.MONDAY_TOKEN
    if (!t) throw new Error("MONDAY_TOKEN ausente no .env.local")
    return new MondayClient(t)
  }

  async gql<T = unknown>(query: string, variables?: Record<string, unknown>): Promise<T> {
    for (let tentativa = 0; ; tentativa++) {
      let r: Response
      try {
        r = await fetch(API, {
          method: "POST",
          headers: { Authorization: this.token, "Content-Type": "application/json", "API-Version": API_VERSION },
          body: JSON.stringify({ query, variables }),
          signal: AbortSignal.timeout(45_000),
        })
      } catch (e) {
        // conexão caiu / tempo esgotado ("fetch failed"): acontece de vez em quando com a API do Monday
        if (tentativa < 3) {
          await new Promise((res) => setTimeout(res, 1500 * (tentativa + 1)))
          continue
        }
        throw new Error(`Monday API inacessível: ${falhaDeRede(e)}`)
      }
      const j = (await r.json().catch(() => ({}))) as { data?: T; errors?: { message: string }[]; error_message?: string }
      const erro = j.errors?.map((e) => e.message).join("; ") || j.error_message
      // limite de complexidade/taxa ou instabilidade do Monday: espera e tenta de novo
      if ((r.status === 429 || r.status >= 500 || /complexity|rate limit/i.test(erro ?? "")) && tentativa < 4) {
        await new Promise((res) => setTimeout(res, (r.status >= 500 ? 2000 : 5000) * (tentativa + 1)))
        continue
      }
      if (!r.ok || erro) throw new Error(`Monday API: ${erro || `HTTP ${r.status}`}`)
      return j.data as T
    }
  }

  async boards(ids: number[]) {
    const d = await this.gql<{ boards: { id: string; name: string; groups: { id: string; title: string }[] }[] }>(
      `query ($b: [ID!]) { boards(ids: $b) { id name groups { id title } } }`,
      { b: ids }
    )
    return d.boards
  }

  async grupoPorTitulo(boardId: number, titulo: string) {
    const [board] = await this.boards([boardId])
    if (!board) throw new Error(`Board ${boardId} não encontrado (ou token sem acesso)`)
    const g = acharGrupo(board.groups, titulo)
    if (!g) throw new Error(`Grupo "${titulo}" não existe no board "${board.name}". Grupos: ${board.groups.map((x) => x.title).join(" | ")}`)
    return { board: board.name, grupo: g }
  }

  /** Itens de um grupo com os valores das colunas pedidas (texto e valor bruto), paginando. */
  async itensBrutos(boardId: number, grupoId: string, colunas: string[]): Promise<ItemBruto[]> {
    type Pag = { cursor: string | null; items: { id: string; name: string; column_values: { id: string; text: string | null; value: string | null }[] }[] }
    const campos = `cursor items { id name column_values(ids: ${JSON.stringify(colunas)}) { id text value } }`
    const d = await this.gql<{ boards: { groups: { items_page: Pag }[] }[] }>(
      `query ($b: [ID!], $g: [String]) { boards(ids: $b) { groups(ids: $g) { items_page(limit: 200) { ${campos} } } } }`,
      { b: [boardId], g: [grupoId] }
    )
    let pag: Pag = d.boards[0].groups[0].items_page
    const brutos = [...pag.items]
    while (pag.cursor) {
      const n = await this.gql<{ next_items_page: Pag }>(`query ($c: String!) { next_items_page(cursor: $c, limit: 200) { ${campos} } }`, { c: pag.cursor })
      pag = n.next_items_page
      brutos.push(...pag.items)
    }
    return brutos.map((it) => ({
      id: it.id,
      name: it.name,
      valores: Object.fromEntries(it.column_values.map((c) => [c.id, { text: c.text ?? "", value: c.value }])),
    }))
  }

  async itensDoGrupo(boardId: number, grupoId: string, colunaCnpj: string, colunaArquivo: string): Promise<ItemMonday[]> {
    const brutos = await this.itensBrutos(boardId, grupoId, [colunaCnpj, colunaArquivo])
    return brutos
      .filter((it) => !ehLinhaDePacote(it.name))
      .map((it) => {
        const dig = soDigitos(it.valores[colunaCnpj]?.text ?? "")
        return { id: it.id, name: it.name, cnpj: dig.length === 14 ? dig : null, arquivos: nomesDeArquivos(it.valores[colunaArquivo]?.value) }
      })
  }

  /** Esvazia uma coluna de arquivo do item (para substituir o zip do pacote). */
  async limparArquivos(boardId: number, itemId: string, coluna: string) {
    await this.gql(`mutation ($b: ID!, $i: ID!, $c: String!, $v: JSON!) { change_column_value(board_id: $b, item_id: $i, column_id: $c, value: $v) { id } }`, {
      b: boardId,
      i: itemId,
      c: coluna,
      v: JSON.stringify({ clear_all: true }),
    })
  }

  async criarItem(boardId: number, grupoId: string, nome: string): Promise<string> {
    const d = await this.gql<{ create_item: { id: string } }>(
      `mutation ($b: ID!, $g: String!, $n: String!) { create_item(board_id: $b, group_id: $g, item_name: $n) { id } }`,
      { b: boardId, g: grupoId, n: nome }
    )
    return d.create_item.id
  }

  /**
   * Anexa um arquivo na coluna de arquivo do item (opcionalmente com outro nome no Monday).
   * `arquivo` = caminho no disco, ou os bytes (app publicado: o arquivo vem do navegador).
   */
  async anexar(itemId: string, colunaArquivo: string, arquivo: string | Uint8Array, nomeNoMonday?: string): Promise<string> {
    const nome = nomeNoMonday ?? (typeof arquivo === "string" ? path.basename(arquivo) : "arquivo")
    const tipo = /\.zip$/i.test(nome) ? "application/zip" : /\.png$/i.test(nome) ? "image/png" : "application/pdf"
    const bytes = typeof arquivo === "string" ? fs.readFileSync(arquivo) : arquivo
    const form = new FormData()
    form.append("query", `mutation ($file: File!) { add_file_to_column(item_id: ${Number(itemId)}, column_id: "${colunaArquivo}", file: $file) { id } }`)
    form.append("variables[file]", new Blob([new Uint8Array(bytes)], { type: tipo }), nome)
    for (let tentativa = 0; ; tentativa++) {
      const r = await fetch(API_FILE, { method: "POST", headers: { Authorization: this.token, "API-Version": API_VERSION }, body: form })
      const j = (await r.json().catch(() => ({}))) as { data?: { add_file_to_column: { id: string } }; errors?: { message: string }[]; error_message?: string }
      const erro = j.errors?.map((e) => e.message).join("; ") || j.error_message
      if ((r.status === 429 || r.status >= 500) && tentativa < 3) {
        await new Promise((res) => setTimeout(res, 4000 * (tentativa + 1)))
        continue
      }
      if (!r.ok || erro || !j.data) throw new Error(`Upload Monday: ${erro || `HTTP ${r.status}`}`)
      return j.data.add_file_to_column.id
    }
  }
}

/** Motivo legível de uma falha de rede do fetch (o "fetch failed" do Node esconde a causa em `cause`). */
function falhaDeRede(e: unknown) {
  const c = (e as { cause?: { code?: string; message?: string } })?.cause
  if (e instanceof Error && e.name === "TimeoutError") return "sem resposta em 45 s"
  return c?.code || c?.message || (e instanceof Error ? e.message : String(e))
}

export type ItemBruto = { id: string; name: string; valores: Record<string, { text: string; value: string | null }> }

/** Nomes dos arquivos de uma coluna de arquivo (valor bruto JSON do Monday). */
export function nomesDeArquivos(valor: string | null | undefined): string[] {
  try {
    return ((JSON.parse(valor || "{}").files ?? []) as { name: string }[]).map((f) => f.name)
  } catch {
    return []
  }
}

/** Linhas criadas pela ferramenta no board EXT para os zips do trimestre (não são fundos). */
export const PREFIXO_PACOTE = "📦"
export function ehLinhaDePacote(nome: string) {
  return nome.trim().startsWith(PREFIXO_PACOTE)
}

export function normalizar(s: string) {
  return s.normalize("NFD").replace(/[̀-ͯ°º]/g, "").replace(/\s+/g, " ").trim().toLowerCase()
}

export function acharGrupo<G extends { title: string }>(grupos: G[], titulo: string) {
  return grupos.find((x) => normalizar(x.title) === normalizar(titulo))
}

/* ── situação dos boards (painel) ─────────────────────────────────── */

export type StatusBoard = {
  boardId: number
  board?: string
  grupo: string
  grupoExiste: boolean
  itens?: number
  comRelatorio?: number
  /** zips já anexados nas linhas "📦" do pacote */
  pacotes?: { relatorios: string[]; protocolos: string[] }
  erro?: string
}

type EntradaCache = { quando: number; valor: StatusBoard }
const g = globalThis as unknown as { __statusMonday?: Map<string, EntradaCache>; __statusMondayRodando?: Promise<void> | null }
const cacheStatus = (g.__statusMonday ??= new Map())
const TTL_MS = 45_000
/** Se a releitura falhar, a última leitura boa continua valendo por até 10 min (depois o erro aparece). */
export const MANTER_LEITURA_MS = 10 * 60_000

export function invalidarStatusMonday(boardId?: number) {
  if (boardId === undefined) cacheStatus.clear()
  else for (const k of cacheStatus.keys()) if (k.startsWith(`${boardId}|`)) cacheStatus.delete(k)
}

type Alvo = { boardId: number; grupo: string }

async function lerBoards(cfg: Config, alvos: Alvo[]) {
  const mc = MondayClient.doEnv()
  const boards = await mc.boards([...new Set(alvos.map((a) => a.boardId))])
  await Promise.all(
    alvos.map(async ({ boardId, grupo }) => {
      const b = boards.find((x) => Number(x.id) === boardId)
      let valor: StatusBoard
      if (!b) valor = { boardId, grupo, grupoExiste: false, erro: "Board não encontrado ou sem acesso" }
      else {
        const gr = acharGrupo(b.groups, grupo)
        if (!gr) valor = { boardId, board: b.name, grupo, grupoExiste: false }
        else {
          try {
            const brutos = await mc.itensBrutos(boardId, gr.id, [cfg.monday.colunaCnpj, cfg.monday.colunaArquivo])
            const fundos = brutos.filter((i) => !ehLinhaDePacote(i.name))
            const zips = (palavra: RegExp) =>
              brutos.filter((i) => ehLinhaDePacote(i.name) && palavra.test(i.name)).flatMap((i) => nomesDeArquivos(i.valores[cfg.monday.colunaArquivo]?.value))
            valor = {
              boardId,
              board: b.name,
              grupo,
              grupoExiste: true,
              itens: fundos.length,
              comRelatorio: fundos.filter((i) => nomesDeArquivos(i.valores[cfg.monday.colunaArquivo]?.value).length).length,
              pacotes: { relatorios: zips(/relat/i), protocolos: zips(/protoc/i) },
            }
          } catch (e) {
            // falha passageira (rede): mantém a última leitura boa e tenta de novo no próximo ciclo
            const anterior = cacheStatus.get(`${boardId}|${grupo}`)
            if (anterior && !anterior.valor.erro && Date.now() - anterior.quando < MANTER_LEITURA_MS) return
            valor = { boardId, board: b.name, grupo, grupoExiste: true, erro: e instanceof Error ? e.message : String(e) }
          }
        }
      }
      cacheStatus.set(`${boardId}|${grupo}`, { quando: Date.now(), valor })
    })
  )
}

/**
 * Para cada administradora com Monday: o board tem o grupo do trimestre? Quantos itens já têm o relatório?
 * Devolve na hora o que já se sabe e relê os boards em segundo plano quando o dado passa de 45 s.
 * Só espera quando ainda não há nada em cache (primeira carga) ou com `forcar`.
 */
export async function statusMonday(cfg: Config, forcar = false): Promise<Record<string, StatusBoard & { atualizadoEm?: string }>> {
  // todo board EXT configurado (pacote e/ou anexo por fundo)
  const adms = cfg.administradoras.filter((a) => a.monday)
  const alvos = adms.map((a) => ({ id: a.id, boardId: a.monday!.boardId, grupo: grupoMonday(cfg, a) }))
  if (!alvos.length) return {}
  const chave = (a: Alvo) => `${a.boardId}|${a.grupo}`
  const agora = Date.now()
  const semCache = alvos.filter((a) => !cacheStatus.has(chave(a)))
  const velhos = alvos.filter((a) => forcar || agora - (cacheStatus.get(chave(a))?.quando ?? 0) > TTL_MS)

  try {
    if (forcar || semCache.length) {
      await lerBoards(cfg, forcar ? alvos : semCache)
    } else if (velhos.length && !g.__statusMondayRodando) {
      g.__statusMondayRodando = lerBoards(cfg, velhos)
        .catch(() => {})
        .finally(() => (g.__statusMondayRodando = null))
    }
  } catch (e) {
    const erro = e instanceof Error ? e.message : String(e)
    for (const a of semCache) cacheStatus.set(chave(a), { quando: Date.now(), valor: { boardId: a.boardId, grupo: a.grupo, grupoExiste: false, erro } })
  }

  const saida: Record<string, StatusBoard & { atualizadoEm?: string }> = {}
  for (const a of alvos) {
    const c = cacheStatus.get(chave(a))
    if (c) saida[a.id] = { ...c.valor, atualizadoEm: new Date(c.quando).toISOString() }
  }
  return saida
}

/* ── pipelines ─────────────────────────────────────────────────────── */

export type OpcoesMonday = {
  modo: "simular" | "enviar"
  /** "fundo": cada PDF no item do fundo (casado por CNPJ). "zip": um zip por subpasta em itens "Parte N". */
  formato: "fundo" | "zip"
  limite?: number
  filtro?: string
  pastas?: string[]
}

export function arquivosMonday(cfg: Config, adm: AdministradoraCfg, pastas?: string[]): ArquivoCvm[] {
  return (pastas ?? pastasMonday(adm)).flatMap((p) => listarPdfs(resolverPasta(cfg, p)))
}

export async function executarMonday(cfg: Config, adm: AdministradoraCfg, opts: OpcoesMonday, job: Job) {
  if (!adm.canais.includes("monday") || !adm.monday) throw new Error(`${adm.nome} não tem board no Monday configurado`)
  const mc = MondayClient.doEnv()
  const boardId = adm.monday.boardId
  const { colunaCnpj, colunaArquivo } = cfg.monday
  const { board, grupo } = await mc.grupoPorTitulo(boardId, grupoMonday(cfg, adm))
  job.log(`Monday: board "${board}", grupo "${grupo.title}" — formato ${opts.formato} — modo ${opts.modo.toUpperCase()}`)

  try {
    let arquivos = arquivosMonday(cfg, adm, opts.pastas)
    if (opts.filtro) arquivos = arquivos.filter((a) => a.nome.toLowerCase().includes(opts.filtro!.toLowerCase()) || (a.cnpj ?? "").includes(soDigitos(opts.filtro!) || "§"))
    if (opts.limite) arquivos = arquivos.slice(0, opts.limite)

    if (opts.formato === "zip") return await executarMondayZip(cfg, mc, boardId, grupo.id, arquivos, opts, job)

    const itens = await mc.itensDoGrupo(boardId, grupo.id, colunaCnpj, colunaArquivo)
    job.log(`${itens.length} itens no grupo (${itens.filter((i) => i.arquivos.length).length} já com relatório); ${arquivos.length} PDF(s) nas pastas`)
    job.total = arquivos.length

    const itensPorCnpj = new Map<string, ItemMonday[]>()
    for (const it of itens) if (it.cnpj) itensPorCnpj.set(it.cnpj, [...(itensPorCnpj.get(it.cnpj) ?? []), it])
    const pdfsPorCnpj = new Map<string, number>()
    for (const a of arquivos) if (a.cnpj) pdfsPorCnpj.set(a.cnpj, (pdfsPorCnpj.get(a.cnpj) ?? 0) + 1)

    for (const a of arquivos) {
      if (job.cancelado) break
      const base = { arquivo: `${a.grupo}/${a.nome}`, fundo: a.fundo, cnpj: a.cnpj }
      if (!a.cnpj) {
        job.registrar({ ...base, status: "SEM_CNPJ", detalhe: "Renomeie o arquivo incluindo o CNPJ" })
        continue
      }
      const candidatos = itensPorCnpj.get(a.cnpj) ?? []
      const jaTemEste = candidatos.some((c) => c.arquivos.some((n) => n.toLowerCase() === a.nome.toLowerCase()))
      if ((pdfsPorCnpj.get(a.cnpj) ?? 0) > 1) {
        // diz qual das versões já está no Monday, para facilitar a escolha
        const outros = arquivos.filter((x) => x.cnpj === a.cnpj && x !== a).map((x) => `${x.grupo}/${x.nome}`)
        if (jaTemEste) job.registrar({ ...base, status: "JA_ANEXADO", detalhe: `Esta versão já está no Monday — remova a duplicata: ${outros.join(", ")}` })
        else job.registrar({ ...base, status: "DUPLICADO", detalhe: `Mesmo CNPJ ${formatarCnpj(a.cnpj)} em: ${outros.join(", ")} — deixe só o PDF correto` })
        continue
      }
      if (!candidatos.length) {
        job.registrar({ ...base, status: "SEM_ITEM", detalhe: `Nenhum item com CNPJ ${formatarCnpj(a.cnpj)} no grupo "${grupo.title}" de ${board}` })
        continue
      }
      if (candidatos.length > 1) {
        job.registrar({ ...base, status: "DUPLICADO", detalhe: `${candidatos.length} itens com o mesmo CNPJ no board: ${candidatos.map((c) => c.name).join(" | ")}` })
        continue
      }
      const item = candidatos[0]
      if (jaTemEste) {
        job.registrar({ ...base, status: "JA_ANEXADO", detalhe: `Já está no item "${item.name}"` })
        continue
      }
      if (item.arquivos.length) {
        // não empilha um segundo relatório no item: alguém precisa decidir qual vale
        job.registrar({ ...base, status: "JA_ANEXADO", detalhe: `Item "${item.name}" já tem outro relatório (${item.arquivos.join(", ")}) — não anexado; confira qual é o correto` })
        continue
      }
      if (opts.modo === "simular") {
        job.registrar({ ...base, status: "PRONTO", detalhe: `→ item "${item.name}" #${item.id}` })
        continue
      }
      try {
        await mc.anexar(item.id, colunaArquivo, a.arquivo)
        job.registrar({ ...base, status: "ANEXADO", detalhe: `item "${item.name}" #${item.id}` })
      } catch (e) {
        job.registrar({ ...base, status: "ERRO", detalhe: e instanceof Error ? e.message : String(e) })
      }
    }

    // itens do grupo que seguem sem relatório e sem PDF nas pastas (conferência)
    const cnpjsComPdf = new Set(arquivos.map((a) => a.cnpj).filter(Boolean))
    const faltando = itens.filter((it) => !it.arquivos.length && (!it.cnpj || !cnpjsComPdf.has(it.cnpj)))
    if (faltando.length && !opts.filtro && !opts.limite) {
      job.log(`${faltando.length} item(ns) do grupo sem relatório e sem PDF nas pastas — lista em "Itens sem PDF"`)
      const csv = ["item;cnpj", ...faltando.map((f) => `"${f.name}";"${f.cnpj ? formatarCnpj(f.cnpj) : "sem CNPJ"}"`)].join("\r\n")
      fs.writeFileSync(path.join(job.dir, "itens-sem-pdf.csv"), "﻿" + csv, "utf8")
    }
  } finally {
    if (opts.modo === "enviar") invalidarStatusMonday(boardId)
  }
}

async function executarMondayZip(cfg: Config, mc: MondayClient, boardId: number, grupoId: string, arquivos: ArquivoCvm[], opts: OpcoesMonday, job: Job) {
  const porGrupo = new Map<string, ArquivoCvm[]>()
  for (const a of arquivos) porGrupo.set(a.grupo, [...(porGrupo.get(a.grupo) ?? []), a])
  job.total = porGrupo.size
  const itens = await mc.itensDoGrupo(boardId, grupoId, cfg.monday.colunaCnpj, cfg.monday.colunaArquivo)
  for (const [nomeGrupo, lista] of porGrupo) {
    if (job.cancelado) break
    const nomeZip = `${nomeGrupo}.zip`
    const mb = (lista.reduce((s, a) => s + a.tamanho, 0) / 1024 / 1024).toFixed(1)
    const existente = itens.find((i) => i.name.trim().toLowerCase() === nomeGrupo.trim().toLowerCase())
    const base = { arquivo: nomeZip, fundo: `${lista.length} PDFs (~${mb} MB)` }
    if (existente?.arquivos.some((n) => n.toLowerCase() === nomeZip.toLowerCase())) {
      job.registrar({ ...base, status: "JA_ANEXADO", detalhe: `Item "${existente.name}" já tem ${nomeZip}` })
      continue
    }
    if (opts.modo === "simular") {
      job.registrar({ ...base, status: "PRONTO", detalhe: existente ? `→ item existente "${existente.name}"` : `→ criaria item "${nomeGrupo}"` })
      continue
    }
    try {
      const zip = await criarZip(
        lista.map((a) => a.arquivo),
        path.join(job.dir, "zips", nomeZip),
        nomeGrupo
      )
      const itemId = existente?.id ?? (await mc.criarItem(boardId, grupoId, nomeGrupo))
      await mc.anexar(itemId, cfg.monday.colunaArquivo, zip.caminho)
      job.registrar({ ...base, status: "ANEXADO", detalhe: `item #${itemId} (${(zip.bytes / 1024 / 1024).toFixed(1)} MB)` })
    } catch (e) {
      job.registrar({ ...base, status: "ERRO", detalhe: e instanceof Error ? e.message : String(e) })
    }
  }
}
