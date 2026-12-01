import "server-only"
import path from "node:path"
import { administradora, carregarConfig, grupoMonday, pastasMonday, resolverPasta, type Canal, type Config, expandirPastas } from "./config"
import { comCacheDeListagem, listagemEmCache, listarPdfs } from "./arquivos"
import { conferirProtocolos } from "./protocolos"
import type { ModoFnet } from "./fundosnet/pipeline"
import { loginRecusado, situacaoFundosnet, type SituacaoFnet } from "./fundosnet/consulta"
import { executarMonday, statusMonday, type StatusBoard } from "./monday"
import { executarInterno, statusInterno, type StatusInternoCliente } from "./interno"
import { executarPacote, resumoPacote, type ResumoPacote } from "./pacote"
import type { ModoEmail } from "./email"
import { iniciarJob, jobsAtivos, listarHistorico, type Job, type JobResumo } from "./jobs"
import { loadSecrets } from "./secrets"
import { naVercel } from "./rede"
import { conferenciaPainel, conferidorDoPainel, lerLiberados, situacaoCvm, type ConferenciaPainel, type SituacaoCvm } from "./conferencia"
import { existe, listar } from "./vfs"
import { coberturaDe, type CoberturaPainel } from "./cobertura"
import { pastasDeDestino, type PastaDestino } from "./mover"

export type TipoExecucao = Canal

export type PedidoExecucao = {
  tipo: TipoExecucao
  adm: string
  /** fundosnet/monday: simular | enviar — email: simular | rascunho | enviar */
  modo: string
  formato?: "fundo" | "zip"
  limite?: number
  filtro?: string
  visivel?: boolean
  organizar?: boolean
  /** fundosnet + enviar: ao terminar, anexa os protocolos no quadro interno */
  encadearMonday?: boolean
  /** obrigatório "ENVIAR" para qualquer entrega real */
  confirmacao?: string
  /** CNPJs com divergência CVM × Monday que a pessoa liberou para publicar mesmo assim */
  liberar?: string[]
}

export class ErroPedido extends Error {}

/*
 * Pipelines pesados (Playwright, nodemailer) são carregados só quando uma execução começa.
 * Assim o painel e o diagnóstico não dependem deles para subir — na Vercel o Playwright nem roda.
 */
const pipelineFnet = () => import("./fundosnet/pipeline")
const pipelineEmail = () => import("./email")

const MODOS: Record<TipoExecucao, string[]> = {
  fundosnet: ["simular", "organizar", "enviar"],
  interno: ["simular", "enviar"],
  pacote: ["simular", "enviar"],
  monday: ["simular", "enviar"],
  email: ["simular", "rascunho", "enviar"],
}

export function iniciarExecucao(p: PedidoExecucao): Job {
  const cfg = carregarConfig()
  const adm = administradora(cfg, p.adm)
  if (!MODOS[p.tipo]) throw new ErroPedido(`Tipo inválido: ${p.tipo}`)
  if (!MODOS[p.tipo].includes(p.modo)) throw new ErroPedido(`Modo inválido para ${p.tipo}: ${p.modo}`)
  if (!adm.canais.includes(p.tipo)) throw new ErroPedido(`${adm.nome} não usa ${p.tipo}`)
  if (p.modo === "enviar" && p.confirmacao !== "ENVIAR") throw new ErroPedido("Envio real exige digitar ENVIAR para confirmar")
  // na Vercel não há Drive (G:) nem navegador para o Fundos.NET: execuções ficam no app do computador por enquanto
  if (naVercel()) throw new ErroPedido("Execuções rodam só no app do computador por enquanto — a versão publicada ainda não lê o Drive nem abre o Fundos.NET.")

  for (const j of jobsAtivos.values()) {
    if (j.status !== "rodando") continue
    if (j.tipo === p.tipo && j.administradora === adm.id) throw new ErroPedido(`Já existe uma execução de ${p.tipo} para ${adm.nome} em andamento`)
  }

  const limite = p.limite && p.limite > 0 ? Math.floor(p.limite) : undefined
  const filtro = p.filtro?.trim() || undefined
  const liberar = [...lerLiberados(p.liberar)]

  switch (p.tipo) {
    case "fundosnet": {
      const modo = p.modo as ModoFnet
      const encadear = modo !== "simular" && !!p.encadearMonday && adm.canais.includes("interno")
      return iniciarJob("fundosnet", adm.id, modo, async (job) => {
        const { executarFundosNet } = await pipelineFnet()
        await executarFundosNet(cfg, adm, { modo, limite, filtro, visivel: !!p.visivel, organizarJaEnviados: !!p.organizar, liberar }, job)
        if (encadear && !job.cancelado) {
          // protocolos novos vão para o quadro interno; quem já tem é pulado
          const seguinte = iniciarJob("interno", adm.id, "enviar", (j) => executarInterno(cfg, adm, { modo: "enviar" }, j)).job
          job.log(`Anexação no quadro interno iniciada em seguida: execução ${seguinte.id}`)
        }
      }).job
    }
    case "interno": {
      const modo = p.modo as "simular" | "enviar"
      return iniciarJob("interno", adm.id, modo, (job) => executarInterno(cfg, adm, { modo, limite, filtro }, job)).job
    }
    case "pacote": {
      const modo = p.modo as "simular" | "enviar"
      if (modo === "enviar") {
        const r = resumoPacote(cfg, adm)
        if (!r.liberado) throw new ErroPedido(`Pacote ainda bloqueado: ${r.bloqueios.join("; ")}`)
      }
      return iniciarJob("pacote", adm.id, modo, (job) => executarPacote(cfg, adm, { modo, liberar }, job)).job
    }
    case "monday": {
      const modo = p.modo as "simular" | "enviar"
      const formato = p.formato === "zip" ? "zip" : "fundo"
      return iniciarJob("monday", adm.id, `${modo}-${formato}`, (job) => executarMonday(cfg, adm, { modo, formato, limite, filtro }, job)).job
    }
    case "email": {
      const modo = p.modo as ModoEmail
      return iniciarJob("email", adm.id, modo, async (job) => (await pipelineEmail()).executarEmail(cfg, adm, { modo, limite, filtro, liberar }, job)).job
    }
  }
}

/* ── painel ─────────────────────────────────────────────────────────── */

export type PastaInfo = { caminho: string; existe: boolean; pdfs: number; semCnpj: number }

export type AdmPainel = {
  id: string
  nome: string
  canais: Canal[]
  /** null = não usa Fundos.NET */
  credencial: boolean | null
  /** a senha da conta do Fundos.NET foi recusada (o app não tenta de novo até ela mudar) */
  senhaRecusada: string | null
  /** PDFs aguardando entrega (pastas de origem) */
  aEnviar: PastaInfo[]
  totalAEnviar: number
  semCnpj: number
  publicados: PastaInfo | null
  protocolos: PastaInfo | null
  /** Publicados × Protocolos: quantos publicados têm o protocolo salvo e quais faltam */
  coberturaProtocolos: { publicados: number; comProtocolo: number; faltando: string[] } | null
  /** conferência em tempo real no Fundos.NET do que está "a enviar" (null = não usa Fundos.NET) */
  fnet: SituacaoFnet | null
  monday: (StatusBoard & { pastas: string[]; pdfs: number; atualizadoEm?: string }) | null
  /** pacote do trimestre (zips para o board EXT): liberado só sem pendências */
  pacote: ResumoPacote | null
  /** Monday × pasta: fundos do quadro interno sem relatório onde o app lê (e onde o PDF foi achado) */
  cobertura: CoberturaPainel | null
  /** CVM × Monday: fundos que não podem ser publicados (administrador/gestor na CVM ou Cliente no Monday não batem) */
  conferencia: ConferenciaPainel | null
  /** quadro interno (Lastro 2026): itens do cliente e quantos já têm protocolo / relatório */
  interno: (StatusInternoCliente & { atualizadoEm?: string; carregando: boolean; erro?: string }) | null
  email: { para: string[]; cc: string[] } | null
  ultimas: JobResumo[]
}

export type Painel = {
  /** true = versão publicada (Vercel): sem Drive local e sem execuções */
  nuvem: boolean
  trimestre: { rotulo: string; dataReferencia: string; grupoMonday: string; pastaBase: string; baseExiste: boolean }
  monday: { token: boolean; workspaceId?: number }
  /** cadastro de fundos da CVM usado na conferência */
  cvm: SituacaoCvm
  email: { remetente: string; transporte: string; senha: boolean }
  administradoras: AdmPainel[]
  /** pastas de relatório de todos os clientes: para onde dá para mover um PDF ("Mover para…") */
  pastas: PastaDestino[]
  emAndamento: JobResumo[]
  historico: JobResumo[]
  geradoEm: string
}

function contarPdfs(dir: string, recursivo: boolean): number {
  return listagemEmCache(`contar|${dir}|${recursivo}`, () => contarPdfsAgora(dir, recursivo))
}

function contarPdfsAgora(dir: string, recursivo: boolean): number {
  if (!existe(dir)) return 0
  let n = 0
  for (const d of listar(dir)) {
    if (!d.dir && /\.pdf$/i.test(d.nome)) n++
    else if (recursivo && d.dir) n += contarPdfs(path.join(/*turbopackIgnore: true*/ dir, d.nome), true)
  }
  return n
}

function infoPasta(cfg: Config, caminho: string, recursivo = false): PastaInfo {
  const p = resolverPasta(cfg, caminho)
  if (!existe(p)) return { caminho, existe: false, pdfs: 0, semCnpj: 0 }
  if (recursivo) return { caminho, existe: true, pdfs: contarPdfs(p, true), semCnpj: 0 }
  const pdfs = listarPdfs(p)
  return { caminho, existe: true, pdfs: pdfs.length, semCnpj: pdfs.filter((x) => !x.cnpj).length }
}

export async function montarPainel(forcarMonday = false): Promise<Painel> {
  // cada pasta do Drive é lida uma vez só nesta montagem
  return comCacheDeListagem(() => montarPainelInterno(forcarMonday))
}

async function montarPainelInterno(forcarMonday: boolean): Promise<Painel> {
  const cfg = carregarConfig()
  const sec = loadSecrets()
  const historico = listarHistorico(200)
  const boards = await statusMonday(cfg, forcarMonday)
  const interno = statusInterno(cfg, forcarMonday)

  const administradoras = cfg.administradoras.map((a): AdmPainel => {
    const aEnviar = expandirPastas(cfg, a.pastas.origem).map((o) => infoPasta(cfg, o))
    const publicados = a.pastas.publicados ? infoPasta(cfg, a.pastas.publicados) : null
    // protocolos costumam ter subpastas (ex.: ID\0.Protocolos\Anexados)
    const protocolos = a.pastas.protocolos ? infoPasta(cfg, a.pastas.protocolos, true) : null
    const cob = a.canais.includes("fundosnet") ? conferirProtocolos(cfg, a) : null
    const pastasMon = a.monday ? pastasMonday(cfg, a) : []
    const pdfsMonday = pastasMon.reduce((s, p) => s + (p === a.pastas.publicados && publicados ? publicados.pdfs : infoPasta(cfg, p).pdfs), 0)
    return {
      id: a.id,
      nome: a.nome,
      canais: a.canais,
      credencial: a.contaFundosnet ? !!sec.fundosnet[a.contaFundosnet] : null,
      senhaRecusada: a.contaFundosnet ? (loginRecusado(sec.fundosnet[a.contaFundosnet])?.erro ?? null) : null,
      aEnviar,
      totalAEnviar: aEnviar.reduce((s, p) => s + p.pdfs, 0),
      semCnpj: aEnviar.reduce((s, p) => s + p.semCnpj, 0),
      publicados,
      protocolos,
      coberturaProtocolos: cob ? { publicados: cob.publicados, comProtocolo: cob.comProtocolo, faltando: cob.faltando.map((f) => f.fundo) } : null,
      fnet: a.canais.includes("fundosnet") && sec.fundosnet[a.contaFundosnet!] ? situacaoFundosnet(cfg, a.id) : null,
      monday: a.monday
        ? { ...(boards[a.id] ?? { boardId: a.monday.boardId, grupo: grupoMonday(cfg, a), grupoExiste: false }), pastas: pastasMon, pdfs: pdfsMonday }
        : null,
      pacote: a.canais.includes("pacote") ? resumoPacote(cfg, a, conferidorDoPainel(cfg, a)) : null,
      conferencia: conferenciaPainel(cfg, a),
      cobertura: coberturaDe(cfg, a),
      interno:
        a.canais.includes("interno") && a.clienteInterno
          ? {
              ...(interno.porCliente[a.clienteInterno.toUpperCase()] ?? { itens: 0, comProtocolo: 0, comRelatorio: 0 }),
              atualizadoEm: interno.atualizadoEm,
              carregando: interno.carregando,
              erro: interno.erro,
            }
          : null,
      email: a.email ? { para: a.email.para, cc: a.email.cc ?? [] } : null,
      ultimas: historico.filter((h) => h.administradora === a.id).slice(0, 4),
    }
  })
  return {
    nuvem: naVercel(),
    trimestre: { ...cfg.trimestre, baseExiste: existe(resolverPasta(cfg, "")) },
    monday: { token: !!sec.raw.MONDAY_TOKEN, workspaceId: cfg.monday.workspaceId },
    cvm: situacaoCvm(),
    email: { remetente: cfg.email.remetente, transporte: cfg.email.transporte, senha: !!sec.raw.SMTP_PASS },
    administradoras,
    pastas: pastasDeDestino(cfg),
    emAndamento: historico.filter((h) => h.status === "rodando"),
    historico: historico.slice(0, 30),
    geradoEm: new Date().toISOString(),
  }
}
