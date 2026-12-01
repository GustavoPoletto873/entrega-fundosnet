import { arquivosDaAdministradora, type ArquivoCvm } from "./arquivos"
import { nomeProtocoloPadrao, nomeRelatorioPadrao, type AdministradoraCfg, type Config } from "./config"
import type { Job, StatusItem } from "./jobs"
import { MANTER_LEITURA_MS, MondayClient, acharGrupo, nomesDeArquivos, type ItemBruto } from "./monday"
import { conferirProtocolos } from "./protocolos"
import { formatarCnpj, soDigitos } from "./fundosnet/comum"
import { primeiroCnpjValido } from "./cnpj"
import { fecharItemInterno } from "./nuvem/comum"
import { emSegundoPlano, rodandoEmSegundoPlano } from "./segundo-plano"

/**
 * Quadro interno (Lastro 2026): por fundo, anexa o protocolo (coluna "Protocolos") e — se configurada — o relatório,
 * sempre com o nome padronizado. O casamento é pelo CNPJ no grupo do trimestre, conferindo a coluna "Cliente".
 */

export type OpcoesInterno = { modo: "simular" | "enviar"; limite?: number; filtro?: string }

/* ── situação do quadro interno para o painel (cache + leitura em segundo plano) ── */

export type StatusInternoCliente = { itens: number; comProtocolo: number; comRelatorio: number }
export type StatusInterno = { porCliente: Record<string, StatusInternoCliente>; atualizadoEm?: string; carregando: boolean; erro?: string }

/** Um item do grupo do trimestre (para a conferência Monday × pasta). */
export type ItemInterno = { nome: string; cnpj: string | null; cliente: string; temProtocolo: boolean; temRelatorio: boolean }

type LeituraInterno = {
  porCliente: Record<string, StatusInternoCliente>
  /** CNPJ → valores da coluna "Cliente" dos itens com esse CNPJ no grupo do trimestre (conferência CVM × Monday) */
  clientes: Record<string, string[]>
  itens: ItemInterno[]
}

/** CNPJ do item: a coluna de dígitos, ou a formatada quando a primeira estiver errada (dígito verificador). */
function cnpjDoItem(cfg: Config, it: ItemBruto) {
  const int = cfg.monday.interno!
  return primeiroCnpjValido(it.valores[int.colunaCnpj]?.text, int.colunaCnpjAlternativa ? it.valores[int.colunaCnpjAlternativa]?.text : null)
}

const colunasInterno = (int: NonNullable<Config["monday"]["interno"]>) => [
  int.colunaCnpj,
  int.colunaProtocolo,
  ...(int.colunaCnpjAlternativa ? [int.colunaCnpjAlternativa] : []),
  ...(int.colunaCliente ? [int.colunaCliente] : []),
  ...(int.colunaRelatorio ? [int.colunaRelatorio] : []),
]
const gi = globalThis as unknown as { __statusInterno?: ({ quando: number; erro?: string } & LeituraInterno) | null }
const TTL_INTERNO_MS = 60_000

/** Lê o grupo do trimestre no quadro interno (lança erro se o Monday falhar). */
async function lerQuadroInterno(cfg: Config): Promise<LeituraInterno> {
  const int = cfg.monday.interno!
  const mc = MondayClient.doEnv()
  const [board] = await mc.boards([int.boardId])
  const grupo = board && acharGrupo(board.groups, int.grupo)
  if (!grupo) throw new Error(`Grupo "${int.grupo}" não encontrado no quadro interno`)
  const itens = await mc.itensBrutos(int.boardId, grupo.id, colunasInterno(int))
  const porCliente: Record<string, StatusInternoCliente> = {}
  const clientes: Record<string, string[]> = {}
  const lista: ItemInterno[] = []
  for (const it of itens) {
    const cli = (int.colunaCliente ? it.valores[int.colunaCliente]?.text : "")?.trim().toUpperCase() || "—"
    const s = (porCliente[cli] ??= { itens: 0, comProtocolo: 0, comRelatorio: 0 })
    s.itens++
    const temProtocolo = nomesDeArquivos(it.valores[int.colunaProtocolo]?.value).length > 0
    const temRelatorio = !!int.colunaRelatorio && nomesDeArquivos(it.valores[int.colunaRelatorio]?.value).length > 0
    if (temProtocolo) s.comProtocolo++
    if (temRelatorio) s.comRelatorio++
    const cnpj = cnpjDoItem(cfg, it)
    if (cnpj) (clientes[cnpj] ??= []).push(cli)
    lista.push({ nome: it.name, cnpj, cliente: cli, temProtocolo, temRelatorio })
  }
  return { porCliente, clientes, itens: lista }
}

async function lerInterno(cfg: Config) {
  try {
    gi.__statusInterno = { quando: Date.now(), ...(await lerQuadroInterno(cfg)) }
  } catch (e) {
    // falha passageira (rede): mantém a última leitura boa e tenta de novo no próximo ciclo
    const anterior = gi.__statusInterno
    if (anterior && !anterior.erro && Object.keys(anterior.porCliente).length && Date.now() - anterior.quando < MANTER_LEITURA_MS) return
    gi.__statusInterno = {
      quando: Date.now(),
      porCliente: anterior?.porCliente ?? {},
      clientes: anterior?.clientes ?? {},
      itens: anterior?.itens ?? [],
      erro: e instanceof Error ? e.message : String(e),
    }
  }
}

/** Cliente(s) de cada CNPJ no quadro interno, lidos agora (antes de publicar). Lança erro se o Monday falhar. */
export async function clientesInternoAgora(cfg: Config): Promise<Map<string, string[]>> {
  if (!cfg.monday.interno) return new Map()
  const leitura = await lerQuadroInterno(cfg)
  gi.__statusInterno = { quando: Date.now(), ...leitura }
  return new Map(Object.entries(leitura.clientes))
}

/** Para o painel: a última leitura (null enquanto o quadro não foi lido nenhuma vez). */
export function clientesInternoEmCache(): { clientes: Map<string, string[]> | null; erro?: string } {
  const c = gi.__statusInterno
  if (!c || (!Object.keys(c.clientes ?? {}).length && c.erro)) return { clientes: null, erro: c?.erro }
  return { clientes: new Map(Object.entries(c.clientes ?? {})) }
}

/** Itens do grupo do trimestre da última leitura (null enquanto o quadro não foi lido). */
export function itensInternoEmCache(): ItemInterno[] | null {
  const c = gi.__statusInterno
  return c && c.itens?.length ? c.itens : null
}

/** Nunca espera: devolve o último retrato e relê o quadro em segundo plano quando passa de 60 s (ou com `forcar`). */
export function statusInterno(cfg: Config, forcar = false): StatusInterno {
  if (!cfg.monday.interno) return { porCliente: {}, carregando: false }
  const c = gi.__statusInterno
  const velho = !c || forcar || Date.now() - c.quando > TTL_INTERNO_MS
  if (velho) emSegundoPlano("quadro-interno", () => lerInterno(cfg))
  return {
    porCliente: c?.porCliente ?? {},
    atualizadoEm: c ? new Date(c.quando).toISOString() : undefined,
    carregando: rodandoEmSegundoPlano("quadro-interno"),
    erro: c?.erro,
  }
}

/** Depois de anexar, força a próxima leitura. */
export function invalidarStatusInterno() {
  if (gi.__statusInterno) gi.__statusInterno.quando = 0
}

/* ── plano (o mesmo para o app no computador e o publicado) ── */

export type TarefaInterno = { coluna: string; origem: string; nome: string; rotulo: "protocolo" | "relatório" }

export type ItemPlanoInterno = {
  arquivo: string
  fundo: string
  cnpj: string | null
  /** decidido já no plano (sem CNPJ, duplicado, sem item, sem protocolo): nada a anexar */
  status?: StatusItem
  detalhe?: string
  itemId?: string
  itemNome?: string
  /** o que anexar (só colunas ainda vazias) */
  tarefas: TarefaInterno[]
  /** colunas que já tinham arquivo */
  jaTinha: string[]
}

export type PlanoInterno = { quadro: string; grupo: string; boardId: number; itensQuadro: number; itens: ItemPlanoInterno[] }

export async function planejarInterno(cfg: Config, adm: AdministradoraCfg, opts: Omit<OpcoesInterno, "modo">): Promise<PlanoInterno> {
  const int = cfg.monday.interno
  if (!int) throw new Error('Configure "monday.interno" (quadro interno) na config')
  if (!adm.canais.includes("interno")) throw new Error(`${adm.nome} não usa o quadro interno`)

  const mc = MondayClient.doEnv()
  const [board] = await mc.boards([int.boardId])
  if (!board) throw new Error(`Quadro interno ${int.boardId} não encontrado`)
  const grupo = acharGrupo(board.groups, int.grupo)
  if (!grupo) throw new Error(`Grupo "${int.grupo}" não existe em "${board.name}"`)

  const itens = await mc.itensBrutos(int.boardId, grupo.id, colunasInterno(int))
  const porCnpj = new Map<string, ItemBruto[]>()
  for (const it of itens) {
    const d = cnpjDoItem(cfg, it)
    if (d) porCnpj.set(d, [...(porCnpj.get(d) ?? []), it])
  }
  const cliente = (it: ItemBruto) => (int.colunaCliente ? it.valores[int.colunaCliente]?.text?.trim() : "") ?? ""

  // fonte: publicados (+ protocolo encontrado) para quem entrega na CVM; senão, pastas de origem (só relatório)
  const conf = adm.canais.includes("fundosnet") ? conferirProtocolos(cfg, adm) : null
  let lista: ArquivoCvm[] = conf ? conf.lista : arquivosDaAdministradora(cfg, adm)
  if (opts.filtro) {
    const f = opts.filtro.toLowerCase()
    lista = lista.filter((a) => a.nome.toLowerCase().includes(f) || (a.cnpj ?? "").includes(soDigitos(f) || "§"))
  }
  if (opts.limite) lista = lista.slice(0, opts.limite)
  const pdfsPorCnpj = new Map<string, ArquivoCvm[]>()
  for (const a of lista) if (a.cnpj) pdfsPorCnpj.set(a.cnpj, [...(pdfsPorCnpj.get(a.cnpj) ?? []), a])

  const plano = lista.map((a): ItemPlanoInterno => {
    const base = { arquivo: a.nome, fundo: a.fundo, cnpj: a.cnpj, tarefas: [], jaTinha: [] }
    if (!a.cnpj) return { ...base, status: "SEM_CNPJ", detalhe: "Nome sem CNPJ — não dá para achar o item" }
    const mesmos = pdfsPorCnpj.get(a.cnpj) ?? []
    // dois PDFs para o mesmo fundo: não escolhe sozinho qual vai para o item
    if (mesmos.length > 1)
      return { ...base, status: "DUPLICADO", detalhe: `Mesmo CNPJ em: ${mesmos.filter((x) => x !== a).map((x) => `${x.grupo}/${x.nome}`).join(", ")} — deixe só o correto` }
    const candidatos = porCnpj.get(a.cnpj) ?? []
    const doCliente = adm.clienteInterno ? candidatos.filter((c) => cliente(c).toLowerCase() === adm.clienteInterno!.toLowerCase()) : candidatos
    if (!doCliente.length) {
      const outro = candidatos.map((c) => `"${c.name}" (${cliente(c) || "sem cliente"})`).join(", ")
      return { ...base, status: "SEM_ITEM", detalhe: `Nenhum item ${formatarCnpj(a.cnpj)} do cliente ${adm.clienteInterno} em "${grupo.title}"${outro ? ` — existe como ${outro}` : ""}` }
    }
    if (doCliente.length > 1) return { ...base, status: "DUPLICADO", detalhe: `${doCliente.length} itens com o mesmo CNPJ: ${doCliente.map((c) => c.name).join(" | ")}` }
    const item = doCliente[0]
    const protocolo = conf?.protocoloDe.get(a)
    if (conf && !protocolo) return { ...base, status: "SEM_PROTOCOLO", detalhe: "Publicado sem protocolo na pasta — rode Organizar no Fundos.NET" }

    const todas: TarefaInterno[] = []
    if (protocolo) todas.push({ coluna: int.colunaProtocolo, origem: protocolo, nome: nomeProtocoloPadrao(cfg, a.cnpj), rotulo: "protocolo" })
    if (int.colunaRelatorio) todas.push({ coluna: int.colunaRelatorio, origem: a.arquivo, nome: nomeRelatorioPadrao(cfg, a.cnpj, a.fundo), rotulo: "relatório" })
    const tarefas: TarefaInterno[] = []
    const jaTinha: string[] = []
    for (const t of todas) {
      const existentes = nomesDeArquivos(item.valores[t.coluna]?.value)
      // já tem um arquivo deste fundo (CNPJ no nome) ou qualquer outro? não empilha
      if (existentes.length) jaTinha.push(existentes.some((n) => soDigitos(n).includes(a.cnpj!)) ? t.rotulo : `${t.rotulo} (outro: ${existentes.join(", ")})`)
      else tarefas.push(t)
    }
    return { ...base, itemId: item.id, itemNome: item.name, tarefas, jaTinha }
  })
  return { quadro: board.name, grupo: grupo.title, boardId: int.boardId, itensQuadro: itens.length, itens: plano }
}

export async function executarInterno(cfg: Config, adm: AdministradoraCfg, opts: OpcoesInterno, job: Job) {
  const plano = await planejarInterno(cfg, adm, opts)
  job.log(`Quadro interno "${plano.quadro}" / ${plano.grupo}: ${plano.itensQuadro} itens — ${adm.nome} (Cliente "${adm.clienteInterno ?? "?"}") — modo ${opts.modo.toUpperCase()}`)
  job.total = plano.itens.length
  const mc = MondayClient.doEnv()
  for (const it of plano.itens) {
    if (job.cancelado) break
    const base = { arquivo: it.arquivo, fundo: it.fundo, cnpj: it.cnpj }
    if (it.status) {
      job.registrar({ ...base, status: it.status, detalhe: it.detalhe ?? "" })
      continue
    }
    const feitos: string[] = []
    let erro = ""
    for (const t of it.tarefas) {
      if (opts.modo === "simular") {
        feitos.push(`${t.rotulo} → ${t.nome}`)
        continue
      }
      try {
        await mc.anexar(it.itemId!, t.coluna, t.origem, t.nome)
        feitos.push(`${t.rotulo} ${t.nome}`)
      } catch (e) {
        erro = `${t.rotulo}: ${e instanceof Error ? e.message : String(e)}`
      }
    }
    job.registrar({ ...base, ...fecharItemInterno(opts.modo, it, feitos, erro) })
  }
  if (opts.modo === "enviar") invalidarStatusInterno()
}
