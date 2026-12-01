import "server-only"
import path from "node:path"
import { acharPdfComCnpj, arquivosDaAdministradora, cnpjsRepetidos, filtrarArquivos } from "../arquivos"
import { nomeProtocoloPadrao, pastaPacote, resolverPasta, type AdministradoraCfg, type Config } from "../config"
import { planejarInterno } from "../interno"
import { MondayClient } from "../monday"
import { SUBPASTAS, montarConteudo, zipsDoPacote } from "../pacote"
import { conferirProtocolos } from "../protocolos"
import { existe, relativoAoTrimestre } from "../vfs"
import { pastasDeBusca } from "../cobertura"
import { conferidorDaExecucao, conferidorFresco, lerLiberados, textoVeredicto, type Veredicto } from "../conferencia"
import type { ItemPlanoFnet, PastaParaVarrer, PlanoFnet, PlanoInternoNuvem, PlanoPacote } from "./comum"

/** Caminho relativo à pasta do trimestre (com "/") — o que o navegador entende. */
export function rel(cfg: Config, caminho: string): string {
  const r = relativoAoTrimestre(caminho, cfg.trimestre.pastaBase)
  if (r === null) throw new Error(`Pasta fora do trimestre (o app publicado só enxerga ${cfg.trimestre.pastaBase}): ${caminho}`)
  return r
}

/** Pastas que o navegador precisa varrer para o servidor montar painel e planos (só elas: a pasta do trimestre tem dezenas de milhares de PDFs de lastro). */
export function pastasParaVarrer(cfg: Config): PastaParaVarrer[] {
  const mapa = new Map<string, boolean>([["", false]])
  const add = (p: string | undefined, recursivo = false) => {
    if (!p) return
    // curinga ("PARTE *"): o navegador não sabe quais subpastas existem — varre a pasta de cima inteira
    const curinga = /[\\/][^\\/]*\*[^\\/]*$/.test(p)
    const r = relativoAoTrimestre(resolverPasta(cfg, curinga ? p.replace(/[\\/][^\\/]*$/, "") : p), cfg.trimestre.pastaBase)
    if (r !== null) mapa.set(r, (mapa.get(r) ?? false) || recursivo || curinga)
  }
  for (const a of cfg.administradoras) {
    a.pastas.origem.forEach((p) => add(p))
    add(a.pastas.publicados)
    // protocolos costumam ter subpastas (ex.: "Anexados")
    add(a.pastas.protocolos, true)
    a.pastas.nix?.forEach((p) => add(p))
    a.pastas.revisoes?.forEach((p) => add(p))
    // conferência Monday × pasta: procura relatórios esquecidos nas pastas de relatórios do cliente
    if (a.clienteInterno) pastasDeBusca(cfg, a).forEach((p) => add(p, true))
    if (a.monday) (a.monday.pastas ?? a.pastas.origem).forEach((p) => add(p))
  }
  return [...mapa].map(([r, recursivo]) => ({ rel: r, recursivo }))
}

/* ── planos (rodam dentro de comRetrato) ── */

export async function planejarFnet(cfg: Config, adm: AdministradoraCfg, modo: string, filtro?: string, limite?: number, liberar?: string[]): Promise<PlanoFnet> {
  if (!adm.canais.includes("fundosnet")) throw new Error(`${adm.nome} não é entregue pelo Fundos.NET`)
  if (!["simular", "enviar", "organizar"].includes(modo)) throw new Error(`Modo inválido: ${modo}`)
  if (modo !== "simular" && (!adm.pastas.publicados || !adm.pastas.protocolos)) throw new Error(`${adm.id}: configure pastas.publicados e pastas.protocolos`)

  let arquivos = filtrarArquivos(arquivosDaAdministradora(cfg, adm), filtro)
  if (limite) arquivos = arquivos.slice(0, limite)
  const semProtocolo = modo === "organizar" ? filtrarArquivos(conferirProtocolos(cfg, adm)?.faltando ?? [], filtro) : []
  const repetidos = cnpjsRepetidos(arquivos)
  const pastaProt = adm.pastas.protocolos ? resolverPasta(cfg, adm.pastas.protocolos) : null
  const pastaPub = adm.pastas.publicados ? resolverPasta(cfg, adm.pastas.publicados) : null
  const nomesProtocolo: Record<string, string> = {}

  // conferência CVM × Monday antes de publicar (Organizar não envia nada: não precisa)
  let conferir: ((cnpj: string) => Veredicto) | null = null
  const avisosPlano: string[] = []
  if (modo !== "organizar" && arquivos.length) {
    try {
      conferir = await conferidorDaExecucao(cfg, adm)
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e)
      if (modo === "enviar") throw new Error(`${m} — sem a conferência CVM × Monday nada é enviado`)
      avisosPlano.push(`Simulação sem a conferência CVM × Monday: ${m}`)
    }
  }
  const liberados = lerLiberados(liberar)

  const itens: ItemPlanoFnet[] = []
  for (const a of arquivos) {
    const base = { rel: rel(cfg, a.arquivo), nome: a.nome, fundo: a.fundo, cnpj: a.cnpj, temProtocolo: false, publicadosTemNome: false }
    if (!a.cnpj) {
      itens.push({ ...base, acao: "registrar", status: "SEM_CNPJ", detalhe: "Renomeie o arquivo incluindo o CNPJ (14 dígitos)" })
      continue
    }
    if (repetidos.has(a.cnpj)) {
      itens.push({ ...base, acao: "registrar", status: "DUPLICADO", detalhe: "Mais de um PDF para este CNPJ — mantenha só um na pasta" })
      continue
    }
    const v = conferir?.(a.cnpj)
    if (v && !v.ok && !liberados.has(a.cnpj)) {
      itens.push({ ...base, acao: "registrar", status: "DIVERGENTE", detalhe: `Não ${modo === "enviar" ? "enviado" : "seria enviado"}: ${textoVeredicto(v)}` })
      continue
    }
    nomesProtocolo[a.cnpj] = nomeProtocoloPadrao(cfg, a.cnpj)
    const obs = v ? [...(v.ok ? [] : ["liberado apesar da divergência CVM × Monday"]), ...v.avisos].join(" · ") : ""
    itens.push({
      ...base,
      ...(obs ? { observacao: obs } : {}),
      acao: "enviar",
      temProtocolo: !!pastaProt && !!acharPdfComCnpj(pastaProt, a.cnpj),
      publicadosTemNome: !!pastaPub && existe(path.join(/*turbopackIgnore: true*/ pastaPub, a.nome)),
    })
  }
  for (const a of semProtocolo) {
    const base = { rel: rel(cfg, a.arquivo), nome: `Publicados/${a.nome}`, fundo: a.fundo, cnpj: a.cnpj, temProtocolo: false, publicadosTemNome: true }
    if (!a.cnpj) {
      itens.push({ ...base, acao: "registrar", status: "SEM_CNPJ", detalhe: "Publicado sem CNPJ no nome — não dá para localizar a entrega; gere o protocolo manualmente" })
      continue
    }
    nomesProtocolo[a.cnpj] = nomeProtocoloPadrao(cfg, a.cnpj)
    itens.push({ ...base, acao: "protocolo" })
  }
  return {
    tipo: "fundosnet",
    pastas: { publicados: pastaPub && rel(cfg, pastaPub), protocolos: pastaProt && rel(cfg, pastaProt) },
    nomesProtocolo,
    pausaEntreEnviosMs: cfg.fundosnet.pausaEntreEnviosMs,
    avisos: avisosPlano,
    itens,
  }
}

export async function planejarInternoNuvem(cfg: Config, adm: AdministradoraCfg, filtro?: string, limite?: number): Promise<PlanoInternoNuvem> {
  const p = await planejarInterno(cfg, adm, { filtro, limite })
  return {
    tipo: "interno",
    quadro: p.quadro,
    grupo: p.grupo,
    boardId: p.boardId,
    itensQuadro: p.itensQuadro,
    itens: p.itens.map((it) => ({ ...it, tarefas: it.tarefas.map((t) => ({ coluna: t.coluna, rel: rel(cfg, t.origem), nome: t.nome, rotulo: t.rotulo })) })),
  }
}

export async function planejarPacote(cfg: Config, adm: AdministradoraCfg, liberar?: string[]): Promise<PlanoPacote> {
  if (!adm.canais.includes("pacote") || !adm.monday) throw new Error(`${adm.nome} não tem pacote/board EXT configurado`)
  const c = montarConteudo(cfg, adm, await conferidorFresco(cfg, adm, liberar))
  const conv = (l: typeof c.relatorios) => l.map((e) => ({ rel: rel(cfg, e.origem), nome: e.nome, cnpj: e.cnpj, fundo: e.fundo }))
  const [board] = await MondayClient.doEnv()
    .boards([adm.monday.boardId])
    .catch(() => [])
  return {
    tipo: "pacote",
    pasta: rel(cfg, pastaPacote(cfg, adm)),
    subpastas: { ...SUBPASTAS },
    relatorios: conv(c.relatorios),
    nix: conv(c.nix),
    protocolos: conv(c.protocolos),
    bloqueios: c.bloqueios,
    problemas: c.problemas,
    zips: zipsDoPacote(cfg, adm, c).map((z) => ({ nome: z.nome, linha: z.linha, entradas: z.entradas.map((e) => ({ rel: rel(cfg, e.origem), nomeNoZip: e.nomeNoZip })) })),
    board: board?.name ?? String(adm.monday.boardId),
  }
}
