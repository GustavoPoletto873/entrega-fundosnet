import { listarPdfs, type ArquivoCvm } from "./arquivos"
import { nomeProtocoloPadrao, nomeRelatorioPadrao, resolverPasta, type AdministradoraCfg, type Config } from "./config"
import type { Job, StatusItem } from "./jobs"
import { MondayClient, acharGrupo, nomesDeArquivos, type ItemBruto } from "./monday"
import { conferirProtocolos } from "./protocolos"
import { formatarCnpj, soDigitos } from "./fundosnet/comum"

/**
 * Quadro interno (Lastro 2026): por fundo, anexa o protocolo (coluna "Protocolos") e — se configurada — o relatório,
 * sempre com o nome padronizado. O casamento é pelo CNPJ no grupo do trimestre, conferindo a coluna "Cliente".
 */

export type OpcoesInterno = { modo: "simular" | "enviar"; limite?: number; filtro?: string }

/* ── situação do quadro interno para o painel (cache + leitura em segundo plano) ── */

export type StatusInternoCliente = { itens: number; comProtocolo: number; comRelatorio: number }
export type StatusInterno = { porCliente: Record<string, StatusInternoCliente>; atualizadoEm?: string; carregando: boolean; erro?: string }

const gi = globalThis as unknown as { __statusInterno?: { quando: number; porCliente: Record<string, StatusInternoCliente>; erro?: string } | null; __statusInternoRodando?: Promise<void> | null }
const TTL_INTERNO_MS = 60_000

async function lerInterno(cfg: Config) {
  const int = cfg.monday.interno!
  try {
    const mc = MondayClient.doEnv()
    const [board] = await mc.boards([int.boardId])
    const grupo = board && acharGrupo(board.groups, int.grupo)
    if (!grupo) throw new Error(`Grupo "${int.grupo}" não encontrado no quadro interno`)
    const colunas = [int.colunaProtocolo, ...(int.colunaCliente ? [int.colunaCliente] : []), ...(int.colunaRelatorio ? [int.colunaRelatorio] : [])]
    const itens = await mc.itensBrutos(int.boardId, grupo.id, colunas)
    const porCliente: Record<string, StatusInternoCliente> = {}
    for (const it of itens) {
      const cli = (int.colunaCliente ? it.valores[int.colunaCliente]?.text : "")?.trim().toUpperCase() || "—"
      const s = (porCliente[cli] ??= { itens: 0, comProtocolo: 0, comRelatorio: 0 })
      s.itens++
      if (nomesDeArquivos(it.valores[int.colunaProtocolo]?.value).length) s.comProtocolo++
      if (int.colunaRelatorio && nomesDeArquivos(it.valores[int.colunaRelatorio]?.value).length) s.comRelatorio++
    }
    gi.__statusInterno = { quando: Date.now(), porCliente }
  } catch (e) {
    gi.__statusInterno = { quando: Date.now(), porCliente: gi.__statusInterno?.porCliente ?? {}, erro: e instanceof Error ? e.message : String(e) }
  }
}

/** Nunca espera: devolve o último retrato e relê o quadro em segundo plano quando passa de 60 s (ou com `forcar`). */
export function statusInterno(cfg: Config, forcar = false): StatusInterno {
  if (!cfg.monday.interno) return { porCliente: {}, carregando: false }
  const c = gi.__statusInterno
  const velho = !c || forcar || Date.now() - c.quando > TTL_INTERNO_MS
  if (velho && !gi.__statusInternoRodando) gi.__statusInternoRodando = lerInterno(cfg).finally(() => (gi.__statusInternoRodando = null))
  return {
    porCliente: c?.porCliente ?? {},
    atualizadoEm: c ? new Date(c.quando).toISOString() : undefined,
    carregando: !!gi.__statusInternoRodando,
    erro: c?.erro,
  }
}

/** Depois de anexar, força a próxima leitura. */
export function invalidarStatusInterno() {
  if (gi.__statusInterno) gi.__statusInterno.quando = 0
}

export async function executarInterno(cfg: Config, adm: AdministradoraCfg, opts: OpcoesInterno, job: Job) {
  const int = cfg.monday.interno
  if (!int) throw new Error('Configure "monday.interno" (quadro interno) na config')
  if (!adm.canais.includes("interno")) throw new Error(`${adm.nome} não usa o quadro interno`)

  const mc = MondayClient.doEnv()
  const [board] = await mc.boards([int.boardId])
  if (!board) throw new Error(`Quadro interno ${int.boardId} não encontrado`)
  const grupo = acharGrupo(board.groups, int.grupo)
  if (!grupo) throw new Error(`Grupo "${int.grupo}" não existe em "${board.name}"`)

  const colunas = [int.colunaCnpj, int.colunaProtocolo, ...(int.colunaCliente ? [int.colunaCliente] : []), ...(int.colunaRelatorio ? [int.colunaRelatorio] : [])]
  const itens = await mc.itensBrutos(int.boardId, grupo.id, colunas)
  const porCnpj = new Map<string, ItemBruto[]>()
  for (const it of itens) {
    const d = soDigitos(it.valores[int.colunaCnpj]?.text ?? "")
    if (d.length === 14) porCnpj.set(d, [...(porCnpj.get(d) ?? []), it])
  }
  const cliente = (it: ItemBruto) => (int.colunaCliente ? it.valores[int.colunaCliente]?.text?.trim() : "") ?? ""
  job.log(`Quadro interno "${board.name}" / ${grupo.title}: ${itens.length} itens — ${adm.nome} (Cliente "${adm.clienteInterno ?? "?"}") — modo ${opts.modo.toUpperCase()}`)

  // fonte: publicados (+ protocolo encontrado) para quem entrega na CVM; senão, pastas de origem (só relatório)
  const conf = adm.canais.includes("fundosnet") ? conferirProtocolos(cfg, adm) : null
  let lista: ArquivoCvm[] = conf ? conf.lista : adm.pastas.origem.flatMap((p) => listarPdfs(resolverPasta(cfg, p)))
  if (opts.filtro) {
    const f = opts.filtro.toLowerCase()
    lista = lista.filter((a) => a.nome.toLowerCase().includes(f) || (a.cnpj ?? "").includes(soDigitos(f) || "§"))
  }
  if (opts.limite) lista = lista.slice(0, opts.limite)
  job.total = lista.length
  const pdfsPorCnpj = new Map<string, ArquivoCvm[]>()
  for (const a of lista) if (a.cnpj) pdfsPorCnpj.set(a.cnpj, [...(pdfsPorCnpj.get(a.cnpj) ?? []), a])

  for (const a of lista) {
    if (job.cancelado) break
    const base = { arquivo: a.nome, fundo: a.fundo, cnpj: a.cnpj }
    if (!a.cnpj) {
      job.registrar({ ...base, status: "SEM_CNPJ", detalhe: "Nome sem CNPJ — não dá para achar o item" })
      continue
    }
    const mesmos = pdfsPorCnpj.get(a.cnpj) ?? []
    if (mesmos.length > 1) {
      // dois PDFs para o mesmo fundo: não escolhe sozinho qual vai para o item
      job.registrar({ ...base, status: "DUPLICADO", detalhe: `Mesmo CNPJ em: ${mesmos.filter((x) => x !== a).map((x) => `${x.grupo}/${x.nome}`).join(", ")} — deixe só o correto` })
      continue
    }
    const candidatos = porCnpj.get(a.cnpj) ?? []
    const doCliente = adm.clienteInterno ? candidatos.filter((c) => cliente(c).toLowerCase() === adm.clienteInterno!.toLowerCase()) : candidatos
    if (!doCliente.length) {
      const outro = candidatos.map((c) => `"${c.name}" (${cliente(c) || "sem cliente"})`).join(", ")
      job.registrar({ ...base, status: "SEM_ITEM", detalhe: `Nenhum item ${formatarCnpj(a.cnpj)} do cliente ${adm.clienteInterno} em "${grupo.title}"${outro ? ` — existe como ${outro}` : ""}` })
      continue
    }
    if (doCliente.length > 1) {
      job.registrar({ ...base, status: "DUPLICADO", detalhe: `${doCliente.length} itens com o mesmo CNPJ: ${doCliente.map((c) => c.name).join(" | ")}` })
      continue
    }
    const item = doCliente[0]

    // o que anexar neste item
    const tarefas: { coluna: string; origem: string; nome: string; rotulo: string }[] = []
    const protocolo = conf?.protocoloDe.get(a)
    if (conf && !protocolo) {
      job.registrar({ ...base, status: "SEM_PROTOCOLO", detalhe: "Publicado sem protocolo na pasta — rode Organizar no Fundos.NET" })
      continue
    }
    if (protocolo) tarefas.push({ coluna: int.colunaProtocolo, origem: protocolo, nome: nomeProtocoloPadrao(cfg, a.cnpj), rotulo: "protocolo" })
    if (int.colunaRelatorio) tarefas.push({ coluna: int.colunaRelatorio, origem: a.arquivo, nome: nomeRelatorioPadrao(cfg, a.cnpj, a.fundo), rotulo: "relatório" })

    const feitos: string[] = []
    const jaTinha: string[] = []
    let erro = ""
    for (const t of tarefas) {
      const existentes = nomesDeArquivos(item.valores[t.coluna]?.value)
      // já tem um arquivo deste fundo (CNPJ no nome) ou qualquer outro? não empilha
      if (existentes.length) {
        jaTinha.push(existentes.some((n) => soDigitos(n).includes(a.cnpj!)) ? t.rotulo : `${t.rotulo} (outro: ${existentes.join(", ")})`)
        continue
      }
      if (opts.modo === "simular") {
        feitos.push(`${t.rotulo} → ${t.nome}`)
        continue
      }
      try {
        await mc.anexar(item.id, t.coluna, t.origem, t.nome)
        feitos.push(`${t.rotulo} ${t.nome}`)
      } catch (e) {
        erro = `${t.rotulo}: ${e instanceof Error ? e.message : String(e)}`
      }
    }
    const status: StatusItem = erro ? "ERRO" : feitos.length ? (opts.modo === "simular" ? "PRONTO" : "ANEXADO") : "JA_ANEXADO"
    const partes = [feitos.length && `${opts.modo === "simular" ? "anexaria" : "anexado"}: ${feitos.join("; ")}`, jaTinha.length && `já tinha: ${jaTinha.join("; ")}`, erro]
    job.registrar({ ...base, status, detalhe: `item "${item.name}" — ${partes.filter(Boolean).join(" · ")}` })
  }
  if (opts.modo === "enviar") invalidarStatusInterno()
}
