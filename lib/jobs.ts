import fs from "node:fs"
import path from "node:path"
import { EventEmitter } from "node:events"
import { DATA_DIR } from "./config"

export type StatusItem =
  | "PRONTO" // simulação ok: seria enviado/anexado
  | "ENVIADO" // Fundos.NET: entregue e confirmado
  | "ANEXADO" // Monday: arquivo anexado
  | "EMAIL" // e-mail criado/enviado
  | "JA_ENVIADO" // já existia entrega para a data de referência
  | "JA_ANEXADO" // Monday: item já tem o arquivo
  | "SEM_CNPJ" // nome do arquivo sem CNPJ
  | "SEM_ITEM" // Monday: nenhum item com esse CNPJ
  | "DUPLICADO" // mais de um arquivo/item para o mesmo CNPJ
  | "FUNDO_NAO_ENCONTRADO" // Fundos.NET: conta sem acesso / CNPJ inexistente
  | "SEM_PROTOCOLO" // publicado sem protocolo na pasta
  | "DIVERGENTE" // CVM × Monday: administrador/gestor na CVM ou Cliente no quadro interno não batem — não publicado
  | "ERRO"

export type ResultadoItem = {
  arquivo: string
  fundo?: string
  cnpj?: string | null
  status: StatusItem
  detalhe?: string
  protocolo?: string
  destino?: string
  quando: string
}

export type JobStatus = "rodando" | "concluido" | "erro" | "cancelado"

export type JobResumo = {
  id: string
  tipo: string
  administradora: string
  modo: string
  status: JobStatus
  inicio: string
  fim?: string
  total: number
  processados: number
  contagem: Partial<Record<StatusItem, number>>
  erro?: string
}

export type JobEvento =
  | { tipo: "log"; quando: string; msg: string }
  | { tipo: "item"; item: ResultadoItem }
  | { tipo: "status"; resumo: JobResumo }

/** Uma execução (envio Fundos.NET, anexos Monday, e-mails). Persistida em data/jobs/<id>/. */
export class Job extends EventEmitter {
  readonly id: string
  readonly dir: string
  readonly inicio = new Date()
  status: JobStatus = "rodando"
  total = 0
  itens: ResultadoItem[] = []
  logs: { quando: string; msg: string }[] = []
  fim?: Date
  erro?: string
  private cancelar = false

  constructor(
    readonly tipo: string,
    readonly administradora: string,
    readonly modo: string,
    readonly eco = false
  ) {
    super()
    const ts = this.inicio.toISOString().replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "-")
    this.id = `${ts}-${tipo}-${administradora}`.toLowerCase()
    this.dir = path.join(DATA_DIR, "jobs", this.id)
    fs.mkdirSync(this.dir, { recursive: true })
    this.persistirResumo()
  }

  get cancelado() {
    return this.cancelar
  }

  pedirCancelamento() {
    this.cancelar = true
    this.log("cancelamento solicitado — termina após o item atual")
  }

  log = (msg: string) => {
    const e = { quando: new Date().toISOString(), msg }
    this.logs.push(e)
    fs.appendFileSync(path.join(this.dir, "log.txt"), `[${e.quando.slice(11, 19)}] ${msg}\n`)
    if (this.eco) console.log(`  ${msg}`)
    this.emit("evento", { tipo: "log", ...e } satisfies JobEvento)
  }

  registrar(r: Omit<ResultadoItem, "quando">) {
    const item = { ...r, quando: new Date().toISOString() }
    this.itens.push(item)
    fs.appendFileSync(path.join(this.dir, "itens.jsonl"), JSON.stringify(item) + "\n")
    if (this.eco) console.log(`${item.status.padEnd(20)} ${item.arquivo}${item.detalhe ? `  — ${item.detalhe}` : ""}`)
    this.emit("evento", { tipo: "item", item } satisfies JobEvento)
    this.persistirResumo()
  }

  finalizar(status: JobStatus, erro?: string) {
    this.status = status
    this.erro = erro
    this.fim = new Date()
    this.persistirResumo()
    this.escreverCsv()
    this.emit("evento", { tipo: "status", resumo: this.resumo() } satisfies JobEvento)
  }

  resumo(): JobResumo {
    const contagem: Partial<Record<StatusItem, number>> = {}
    for (const i of this.itens) contagem[i.status] = (contagem[i.status] ?? 0) + 1
    return {
      id: this.id,
      tipo: this.tipo,
      administradora: this.administradora,
      modo: this.modo,
      status: this.status,
      inicio: this.inicio.toISOString(),
      fim: this.fim?.toISOString(),
      total: this.total,
      processados: this.itens.length,
      contagem,
      erro: this.erro,
    }
  }

  private persistirResumo() {
    fs.writeFileSync(path.join(this.dir, "resumo.json"), JSON.stringify(this.resumo(), null, 2))
  }

  private escreverCsv() {
    const cols = ["status", "arquivo", "fundo", "cnpj", "detalhe", "protocolo", "destino", "quando"] as const
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`
    const linhas = [cols.join(";"), ...this.itens.map((i) => cols.map((c) => esc(i[c])).join(";"))]
    // BOM para o Excel abrir acentos corretamente
    fs.writeFileSync(path.join(this.dir, "resultado.csv"), "﻿" + linhas.join("\r\n"), "utf8")
  }
}

/* ── registro em memória (sobrevive ao hot-reload do Next em dev) ── */

const g = globalThis as unknown as { __jobs?: Map<string, Job> }
export const jobsAtivos: Map<string, Job> = (g.__jobs ??= new Map())

/** Roda `fn` dentro de um Job, cuidando de status/erro. Não bloqueia quem chama se `background`. */
export function iniciarJob(
  tipo: string,
  adm: string,
  modo: string,
  fn: (job: Job) => Promise<void>,
  opts: { eco?: boolean } = {}
): { job: Job; pronto: Promise<Job> } {
  const job = new Job(tipo, adm, modo, opts.eco)
  jobsAtivos.set(job.id, job)
  const pronto = (async () => {
    try {
      await fn(job)
      job.finalizar(job.cancelado ? "cancelado" : "concluido")
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      job.log(`ERRO FATAL: ${msg}`)
      job.finalizar("erro", msg)
    }
    return job
  })()
  return { job, pronto }
}

/** Histórico: lê resumos persistidos em data/jobs. */
export function listarHistorico(limite = 50): JobResumo[] {
  const dir = path.join(DATA_DIR, "jobs")
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .sort()
    .reverse()
    .slice(0, limite)
    .map((id) => lerResumo(id))
    .filter((x): x is JobResumo => !!x)
}

export const ID_VALIDO = /^[a-z0-9-]+$/

export function lerResumo(id: string): JobResumo | null {
  if (!ID_VALIDO.test(id)) return null
  const ativo = jobsAtivos.get(id)
  if (ativo) return ativo.resumo()
  try {
    const r = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "jobs", id, "resumo.json"), "utf8")) as JobResumo
    // ficou "rodando" no disco mas não está em memória: o servidor caiu/reiniciou no meio
    if (r.status === "rodando") return { ...r, status: "erro", erro: "Interrompida (servidor reiniciado durante a execução)" }
    return r
  } catch {
    return null
  }
}

export function lerLogs(id: string): { quando: string; msg: string }[] {
  if (!ID_VALIDO.test(id)) return []
  const ativo = jobsAtivos.get(id)
  if (ativo) return ativo.logs
  const p = path.join(DATA_DIR, "jobs", id, "log.txt")
  if (!fs.existsSync(p)) return []
  return fs
    .readFileSync(p, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const m = l.match(/^\[(\d\d:\d\d:\d\d)\] (.*)$/)
      return m ? { quando: m[1], msg: m[2] } : { quando: "", msg: l }
    })
}

export function caminhoArquivoJob(id: string, nome: "resultado.csv" | "itens-sem-pdf.csv"): string | null {
  if (!ID_VALIDO.test(id)) return null
  const p = path.join(DATA_DIR, "jobs", id, nome)
  return fs.existsSync(p) ? p : null
}

export function lerItens(id: string): ResultadoItem[] {
  if (!ID_VALIDO.test(id)) return []
  const ativo = jobsAtivos.get(id)
  if (ativo) return ativo.itens
  const p = path.join(DATA_DIR, "jobs", id, "itens.jsonl")
  if (!fs.existsSync(p)) return []
  return fs
    .readFileSync(p, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l))
}
