"use client"

/*
 * Execuções do app publicado: quem orquestra é o navegador (o servidor não enxerga o Drive).
 * O servidor monta o plano a partir do retrato das pastas; aqui cada item é lido do Drive, mandado para a
 * rota da ação e o resultado é aplicado no Drive (protocolo gravado, PDF movido, zips gerados).
 * O progresso fica na memória da aba (e o histórico no localStorage deste navegador).
 */
import type { JobResumo, JobStatus, ResultadoItem, StatusItem } from "@/lib/jobs"
import {
  LIMITE_CORPO_BYTES,
  base64ParaBytes,
  fecharItemInterno,
  type PastaParaVarrer,
  type PedidoItemFnet,
  type Plano,
  type PlanoFnet,
  type PlanoInternoNuvem,
  type PlanoPacote,
  type RespostaItemFnet,
  type Retrato,
} from "@/lib/nuvem/comum"
import { driveAtual, type Drive } from "./drive"

export type DetalheExecucao = {
  resumo: JobResumo
  itens: ResultadoItem[]
  logs: { quando: string; msg: string }[]
  arquivos: { csv: boolean; semPdf: boolean }
}

export type PedidoNuvem = {
  tipo: "fundosnet" | "interno" | "pacote"
  adm: string
  modo: string
  limite?: number
  filtro?: string
  organizar?: boolean
  encadearMonday?: boolean
  confirmacao?: string
  /** CNPJs com divergência CVM × Monday liberados pela pessoa */
  liberar?: string[]
}

export const TIPOS_NUVEM = ["fundosnet", "interno", "pacote"] as const

/* ── loja (memória + localStorage) ── */

const CHAVE_HIST = "entrega-cvm:execucoes"
const execucoes = new Map<string, DetalheExecucao>()
const cancelados = new Set<string>()
const ouvintes = new Set<() => void>()
let versao = 0

function avisar() {
  versao++
  ouvintes.forEach((f) => f())
}
export function ouvirExecucoes(f: () => void) {
  ouvintes.add(f)
  return () => void ouvintes.delete(f)
}
export const versaoExecucoes = () => versao

function carregarHistorico() {
  try {
    const salvo = JSON.parse(localStorage.getItem(CHAVE_HIST) ?? "[]") as DetalheExecucao[]
    for (const d of salvo) if (!execucoes.has(d.resumo.id)) execucoes.set(d.resumo.id, d)
  } catch {
    /* sem histórico (aba anônima etc.) */
  }
}
let historicoCarregado = false
function garantirHistorico() {
  if (historicoCarregado || typeof window === "undefined") return
  historicoCarregado = true
  carregarHistorico()
}

function salvarHistorico() {
  try {
    const terminadas = [...execucoes.values()]
      .filter((d) => d.resumo.status !== "rodando")
      .sort((a, b) => b.resumo.inicio.localeCompare(a.resumo.inicio))
      .slice(0, 30)
      .map((d) => ({ ...d, logs: d.logs.slice(-300) }))
    localStorage.setItem(CHAVE_HIST, JSON.stringify(terminadas))
  } catch {
    /* localStorage cheio/bloqueado: o histórico fica só nesta aba */
  }
}

export function execucaoNuvem(id: string): DetalheExecucao | null {
  garantirHistorico()
  return execucoes.get(id) ?? null
}

export function listaNuvem(): JobResumo[] {
  garantirHistorico()
  return [...execucoes.values()].map((d) => d.resumo).sort((a, b) => b.inicio.localeCompare(a.inicio))
}

export function cancelarNuvem(id: string) {
  cancelados.add(id)
}

export const ehExecucaoNuvem = (id: string) => id.startsWith("n-")

/* ── execução ── */

/** Fechar/recarregar a aba no meio de uma execução a interromperia: o navegador pergunta antes. */
let abaProtegida = false
function protegerAba() {
  if (abaProtegida) return
  abaProtegida = true
  window.addEventListener("beforeunload", (e) => {
    if ([...execucoes.values()].some((d) => d.resumo.status === "rodando")) e.preventDefault()
  })
}

class Execucao {
  readonly d: DetalheExecucao
  constructor(readonly pedido: PedidoNuvem) {
    const agora = new Date()
    const id = `n-${agora.toISOString().replace(/[-:T]/g, "").slice(0, 14)}-${pedido.tipo}-${pedido.adm}`.toLowerCase()
    this.d = {
      resumo: { id, tipo: pedido.tipo, administradora: pedido.adm, modo: pedido.modo, status: "rodando", inicio: agora.toISOString(), total: 0, processados: 0, contagem: {} },
      itens: [],
      logs: [],
      arquivos: { csv: false, semPdf: false },
    }
    execucoes.set(id, this.d)
    protegerAba()
    avisar()
  }
  get id() {
    return this.d.resumo.id
  }
  get cancelado() {
    return cancelados.has(this.id)
  }
  set total(n: number) {
    this.d.resumo = { ...this.d.resumo, total: n }
    avisar()
  }
  log(msg: string) {
    this.d.logs = [...this.d.logs, { quando: new Date().toISOString(), msg }]
    avisar()
  }
  registrar(i: Omit<ResultadoItem, "quando">) {
    const item = { ...i, quando: new Date().toISOString() }
    const contagem = { ...this.d.resumo.contagem, [i.status]: (this.d.resumo.contagem[i.status] ?? 0) + 1 }
    this.d.itens = [...this.d.itens, item]
    this.d.resumo = { ...this.d.resumo, processados: this.d.resumo.processados + 1, contagem }
    this.log(`${i.status} ${i.fundo || i.arquivo}${i.detalhe ? ` — ${i.detalhe}` : ""}`)
  }
  finalizar(status: JobStatus, erro?: string) {
    this.d.resumo = { ...this.d.resumo, status, fim: new Date().toISOString(), erro }
    if (erro) this.log(`ERRO: ${erro}`)
    salvarHistorico()
    avisar()
  }
}

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init)
  const j = await r.json().catch(() => ({ erro: `HTTP ${r.status} — resposta inesperada do servidor` }))
  if (!r.ok) throw new Error((j as { erro?: string }).erro || `HTTP ${r.status}`)
  return j as T
}

const postJson = <T>(url: string, corpo: unknown) => json<T>(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) })

/** Retrato das pastas que o servidor precisa (o navegador lê o Drive). */
export async function retratoDoDrive(drive: Drive = driveAtual()): Promise<Retrato> {
  const { raiz, pastas } = await json<{ raiz: string; pastas: PastaParaVarrer[] }>("/api/nuvem/pastas")
  return drive.varrer(pastas, raiz)
}

/** Coloca o arquivo no formulário — ou, acima de 4 MB (limite da Vercel), sobe para o Vercel Blob e manda a referência. */
async function anexarNoFormulario(form: FormData, arquivo: Blob, nome: string) {
  form.append("nome", nome)
  if (arquivo.size <= LIMITE_CORPO_BYTES) {
    form.append("arquivo", arquivo, nome)
    return
  }
  const { upload } = await import("@vercel/blob/client")
  const seguro = nome.normalize("NFD").replace(/[^\w.-]+/g, "_")
  const r = await upload(`entrega-cvm/${Date.now()}-${seguro}`, arquivo, {
    access: "private",
    handleUploadUrl: "/api/nuvem/blob",
    multipart: arquivo.size > 20 * 1024 * 1024,
    contentType: /\.zip$/i.test(nome) ? "application/zip" : "application/pdf",
  })
  form.append("blob", r.pathname)
}

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms))
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Inicia uma execução no navegador; devolve o id logo (a execução segue em segundo plano nesta aba). */
export function iniciarExecucaoNuvem(p: PedidoNuvem): string {
  if (!TIPOS_NUVEM.includes(p.tipo)) throw new Error(`${p.tipo} ainda não roda no app publicado`)
  if (p.modo === "enviar" && p.confirmacao !== "ENVIAR") throw new Error("Envio real exige digitar ENVIAR para confirmar")
  for (const d of execucoes.values())
    if (d.resumo.status === "rodando" && d.resumo.tipo === p.tipo && d.resumo.administradora === p.adm) throw new Error(`Já existe uma execução de ${p.tipo} para ${p.adm} em andamento nesta aba`)
  const drive = driveAtual()
  const ex = new Execucao(p)
  void rodar(ex, drive)
  return ex.id
}

async function rodar(ex: Execucao, drive: Drive) {
  const p = ex.pedido
  try {
    ex.log("Lendo as pastas do Drive…")
    const retrato = await retratoDoDrive(drive)
    if (p.tipo !== "interno") ex.log("Conferindo CVM × Monday…")
    const plano = await postJson<Plano>("/api/nuvem/plano", { tipo: p.tipo, adm: p.adm, modo: p.modo, filtro: p.filtro, limite: p.limite, liberar: p.liberar, retrato })
    if (plano.tipo === "fundosnet") await rodarFnet(ex, drive, plano)
    else if (plano.tipo === "interno") await rodarInterno(ex, drive, plano)
    else await rodarPacote(ex, drive, plano)
    ex.finalizar(ex.cancelado ? "cancelado" : "concluido")
    // como no app do computador: depois do Fundos.NET, os protocolos vão para o quadro interno
    if (p.tipo === "fundosnet" && p.modo !== "simular" && p.encadearMonday && !ex.cancelado) {
      const seguinte = iniciarExecucaoNuvem({ tipo: "interno", adm: p.adm, modo: "enviar", confirmacao: "ENVIAR" })
      ex.log(`Anexação no quadro interno iniciada em seguida: execução ${seguinte}`)
    }
  } catch (e) {
    ex.finalizar("erro", msg(e))
  }
}

/* ── Fundos.NET ── */

const LIMITE_FNET = 5000 * 1024

async function rodarFnet(ex: Execucao, drive: Drive, plano: PlanoFnet) {
  const p = ex.pedido
  const n = plano.itens.length
  ex.total = n
  ex.log(`${p.adm}: ${n} item(ns) — referência do trimestre — modo ${p.modo.toUpperCase()}`)
  for (const a of plano.avisos ?? []) ex.log(`⚠ ${a}`)
  // CNPJs que já ganharam protocolo nesta execução (não gera de novo para o mesmo fundo)
  const comProtocolo = new Set<string>()
  for (const [i, it] of plano.itens.entries()) {
    if (ex.cancelado) break
    const base = { arquivo: it.nome, fundo: it.fundo, cnpj: it.cnpj }
    if (it.acao === "registrar" || !it.cnpj) {
      ex.registrar({ ...base, status: it.status ?? "ERRO", detalhe: it.detalhe })
      continue
    }
    if (it.acao === "protocolo" && comProtocolo.has(it.cnpj)) {
      ex.registrar({ ...base, status: "JA_ENVIADO", detalhe: "Protocolo deste CNPJ já foi salvo acima, nesta execução" })
      continue
    }
    ex.log(`[${i + 1}/${n}] ${it.fundo}`)
    let r: RespostaItemFnet
    try {
      const pedido: PedidoItemFnet & { confirmacao?: string } = {
        adm: p.adm,
        modo: p.modo as PedidoItemFnet["modo"],
        acao: it.acao,
        nome: it.nome,
        fundo: it.fundo,
        cnpj: it.cnpj,
        tamanho: 0,
        organizarJaEnviados: p.organizar,
        temProtocolo: it.temProtocolo,
        publicadosTemNome: it.publicadosTemNome,
        confirmacao: p.confirmacao,
      }
      const form = new FormData()
      if (it.acao === "enviar" && p.modo !== "organizar") {
        const pdf = await drive.ler(it.rel)
        if (pdf.size > LIMITE_FNET) throw new Error(`PDF com ${Math.round(pdf.size / 1024)} KB — limite do Fundos.NET é 5000 KB`)
        pedido.tamanho = pdf.size
        await anexarNoFormulario(form, pdf, it.nome)
      }
      form.append("pedido", JSON.stringify(pedido))
      r = await json<RespostaItemFnet>("/api/nuvem/fundosnet", { method: "POST", body: form })
    } catch (e) {
      const aviso = p.modo === "enviar" ? " — confira em Documentos Enviados antes de tentar de novo" : ""
      ex.registrar({ ...base, status: "ERRO", detalhe: msg(e) + aviso })
      continue
    }
    for (const l of r.logs) ex.log(`  ${l}`)

    // o Fundos.NET já respondeu: agora o Drive (gravar protocolo, mover o PDF)
    let protocolo: string | undefined
    let destino: string | undefined
    const falhasDrive: string[] = []
    if (r.protocolo && plano.pastas.protocolos) {
      try {
        const nome = (plano.nomesProtocolo[it.cnpj] ?? `${it.cnpj}.pdf`).replace(/\.pdf$/i, r.protocolo.ext)
        protocolo = `${plano.pastas.protocolos}/${await drive.gravar(plano.pastas.protocolos, nome, base64ParaBytes(r.protocolo.base64))}`
        comProtocolo.add(it.cnpj)
      } catch (e) {
        falhasDrive.push(`não consegui gravar o protocolo (${msg(e)})`)
      }
    }
    if (r.mover && plano.pastas.publicados) {
      try {
        destino = (await drive.mover(it.rel, plano.pastas.publicados, r.status === "ENVIADO" ? "renomear" : "manter")) ?? undefined
      } catch (e) {
        falhasDrive.push(`não consegui mover o PDF para Publicados (${msg(e)})`)
      }
    }
    const obs = it.observacao ? ` ⚠ ${it.observacao}` : ""
    const detalhe = (falhasDrive.length ? `${r.detalhe} — ATENÇÃO: ${falhasDrive.join("; ")}` : r.detalhe) + obs
    ex.registrar({ ...base, status: r.status, detalhe, protocolo, destino })
    if (r.status === "ENVIADO") await espera(plano.pausaEntreEnviosMs)
  }
}

/* ── quadro interno ── */

async function rodarInterno(ex: Execucao, drive: Drive, plano: PlanoInternoNuvem) {
  const p = ex.pedido
  const modo = p.modo as "simular" | "enviar"
  ex.total = plano.itens.length
  ex.log(`Quadro interno "${plano.quadro}" / ${plano.grupo}: ${plano.itensQuadro} itens — ${p.adm} — modo ${modo.toUpperCase()}`)
  for (const it of plano.itens) {
    if (ex.cancelado) break
    const base = { arquivo: it.arquivo, fundo: it.fundo, cnpj: it.cnpj }
    if (it.status) {
      ex.registrar({ ...base, status: it.status, detalhe: it.detalhe })
      continue
    }
    const feitos: string[] = []
    let erro = ""
    for (const t of it.tarefas) {
      if (modo === "simular") {
        feitos.push(`${t.rotulo} → ${t.nome}`)
        continue
      }
      try {
        const arq = await drive.ler(t.rel)
        const form = new FormData()
        form.append("itemId", it.itemId!)
        form.append("coluna", t.coluna)
        form.append("boardId", String(plano.boardId))
        form.append("confirmacao", p.confirmacao ?? "")
        await anexarNoFormulario(form, arq, t.nome)
        await json("/api/nuvem/monday", { method: "POST", body: form })
        feitos.push(`${t.rotulo} ${t.nome}`)
      } catch (e) {
        erro = `${t.rotulo}: ${msg(e)}`
      }
    }
    ex.registrar({ ...base, ...fecharItemInterno(modo, it, feitos, erro) })
  }
}

/* ── pacote ── */

async function rodarPacote(ex: Execucao, drive: Drive, plano: PlanoPacote) {
  const p = ex.pedido
  const listas = [
    [plano.relatorios, plano.subpastas.relatorios],
    [plano.nix, plano.subpastas.nix],
    [plano.protocolos, plano.subpastas.protocolos],
  ] as const
  ex.total = p.modo === "simular" ? plano.relatorios.length + plano.nix.length + plano.protocolos.length + plano.problemas.length : plano.problemas.length + plano.zips.length
  ex.log(`${p.adm}: ${plano.relatorios.length} relatório(s) CVM, ${plano.nix.length} NIX, ${plano.protocolos.length} protocolo(s) — pasta ${plano.pasta}`)
  for (const pr of plano.problemas) ex.registrar({ arquivo: pr.arquivo, fundo: pr.fundo, cnpj: pr.cnpj, status: pr.tipo as StatusItem, detalhe: pr.detalhe })
  if (plano.bloqueios.length) {
    ex.log(`BLOQUEADO: ${plano.bloqueios.join("; ")}`)
    if (p.modo === "enviar") throw new Error(`Pacote bloqueado: ${plano.bloqueios.join("; ")}`)
  }
  if (p.modo === "simular") {
    for (const [lista, sub] of listas)
      for (const e of lista) ex.registrar({ arquivo: e.rel.split("/").pop()!, fundo: e.fundo, cnpj: e.cnpj, status: "PRONTO", detalhe: `→ ${sub}\\${e.nome}` })
    return
  }

  // 1) pastas separadas com nomes padronizados (lê cada PDF uma vez; os bytes servem também para os zips)
  const bytes = new Map<string, Uint8Array>()
  const lerUmaVez = async (rel: string) => {
    let b = bytes.get(rel)
    if (!b) bytes.set(rel, (b = new Uint8Array(await (await drive.ler(rel)).arrayBuffer())))
    return b
  }
  for (const [lista, sub] of listas) {
    if (ex.cancelado) return
    if (!lista.length && sub !== plano.subpastas.relatorios) continue
    const dir = `${plano.pasta}/${sub}`
    ex.log(`atualizando ${dir} (${lista.length} arquivo(s))…`)
    const nomes = new Set(lista.map((e) => e.nome))
    for (const f of await drive.listarArquivos(dir)) if (/\.pdf$/i.test(f) && !nomes.has(f)) await drive.remover(dir, f)
    for (const e of lista) await drive.gravar(dir, e.nome, await lerUmaVez(e.rel), { sobrescrever: true })
  }
  ex.log(`pastas padronizadas atualizadas em ${plano.pasta}`)

  // 2) zips (gravados também na pasta do pacote) → 3) linha "📦" no board EXT
  const { zip } = await import("fflate")
  for (const z of plano.zips) {
    if (ex.cancelado) return
    const arquivo = { arquivo: z.nome, fundo: `${z.entradas.length} arquivo(s)` }
    try {
      ex.log(`gerando ${z.nome}…`)
      const conteudo: Record<string, Uint8Array> = {}
      for (const e of z.entradas) conteudo[e.nomeNoZip] = await lerUmaVez(e.rel)
      const dados = await new Promise<Uint8Array>((res, rej) => zip(conteudo, { level: 6 }, (err, out) => (err ? rej(err) : res(out))))
      const mb = (dados.length / 1024 / 1024).toFixed(1)
      await drive.gravar(plano.pasta, z.nome, dados, { sobrescrever: true })
      ex.log(`${z.nome}: ${mb} MB — enviando ao Monday…`)
      const linha = await postJson<{ itemId: string; coluna: string; boardId: number; local: string }>("/api/nuvem/pacote", { adm: p.adm, linha: z.linha, confirmacao: p.confirmacao })
      const form = new FormData()
      form.append("itemId", linha.itemId)
      form.append("coluna", linha.coluna)
      form.append("boardId", String(linha.boardId))
      form.append("confirmacao", p.confirmacao ?? "")
      await anexarNoFormulario(form, new Blob([new Uint8Array(dados)], { type: "application/zip" }), z.nome)
      await json("/api/nuvem/monday", { method: "POST", body: form })
      ex.registrar({ ...arquivo, fundo: `${z.entradas.length} arquivo(s), ${mb} MB`, status: "ANEXADO", detalhe: `"${z.linha}" em ${linha.local}`, destino: `${plano.pasta}/${z.nome}` })
    } catch (e) {
      ex.registrar({ ...arquivo, status: "ERRO", detalhe: msg(e) })
    }
  }
}
