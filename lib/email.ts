import fs from "node:fs"
import path from "node:path"
import { spawn } from "node:child_process"
import nodemailer from "nodemailer"
import MailComposer from "nodemailer/lib/mail-composer"
import { arquivosDaAdministradora, nomeSeguro } from "./arquivos"
import { preencher, RAIZ, type AdministradoraCfg, type Config } from "./config"
import type { Job } from "./jobs"
import { loadSecrets } from "./secrets"
import { criarZip, dividirEmLotes } from "./zip"
import { conferidorFresco, textoVeredicto } from "./conferencia"

/**
 * simular  — só planeja (quais PDFs em qual e-mail)
 * rascunho — smtp: gera .eml revisáveis em data/jobs/<id>/emails ; outlook: salva em Rascunhos
 * exibir   — outlook: abre a janela do e-mail
 * enviar   — envia
 */
export type ModoEmail = "simular" | "rascunho" | "exibir" | "enviar"

export type Mensagem = {
  de: string
  para: string[]
  cc?: string[]
  assunto: string
  html: string
  anexos: string[]
}

/* ── SMTP (Microsoft 365) ─────────────────────────────────────────── */

function credSmtp(cfg: Config) {
  const raw = loadSecrets().raw
  const user = raw.SMTP_USER || cfg.email.remetente
  const pass = raw.SMTP_PASS
  if (!pass) throw new Error(`SMTP_PASS ausente no .env.local (senha da caixa ${user})`)
  return { user, pass }
}

function transporteSmtp(cfg: Config) {
  const { host, porta } = cfg.email.smtp ?? { host: "smtp.office365.com", porta: 587 }
  return nodemailer.createTransport({
    host,
    port: porta,
    secure: porta === 465,
    requireTLS: porta !== 465,
    auth: credSmtp(cfg),
    connectionTimeout: 20_000,
  })
}

function explicarErroSmtp(e: unknown): Error {
  const msg = e instanceof Error ? e.message : String(e)
  if (/SmtpClientAuthentication is disabled/i.test(msg))
    return new Error("O Microsoft 365 está com 'SMTP AUTH' desligado para esta caixa/tenant — o TI precisa habilitar (Authenticated SMTP) para lastro@, ou usamos a API do Microsoft 365.")
  if (/535|Authentication unsuccessful/i.test(msg)) return new Error(`Usuário/senha recusados pelo Microsoft 365 (${msg.split("\n")[0]}). Se a conta tem MFA, é preciso senha de app ou a API.`)
  return e instanceof Error ? e : new Error(msg)
}

/** Testa login SMTP sem enviar nada. */
export async function verificarSmtp(cfg: Config) {
  try {
    await transporteSmtp(cfg).verify()
    return `Login SMTP ok (${credSmtp(cfg).user} @ ${cfg.email.smtp?.host ?? "smtp.office365.com"})`
  } catch (e) {
    throw explicarErroSmtp(e)
  }
}

async function enviarSmtp(cfg: Config, m: Mensagem) {
  try {
    const info = await transporteSmtp(cfg).sendMail({
      from: m.de,
      to: m.para,
      cc: m.cc,
      subject: m.assunto,
      html: m.html,
      attachments: m.anexos.map((p) => ({ path: p, filename: path.basename(p) })),
    })
    return `ENVIADO (${info.accepted.length} destinatário(s))`
  } catch (e) {
    throw explicarErroSmtp(e)
  }
}

/** Gera um .eml (rascunho: abre como e-mail editável no Outlook clássico; no Novo Outlook, para conferência). */
async function gerarEml(m: Mensagem, destino: string) {
  const mail = new MailComposer({
    from: m.de,
    to: m.para,
    cc: m.cc,
    subject: m.assunto,
    html: m.html,
    headers: { "X-Unsent": "1" },
    attachments: m.anexos.map((p) => ({ path: p, filename: path.basename(p) })),
  })
  const buf = await new Promise<Buffer>((res, rej) => mail.compile().build((err, b) => (err ? rej(err) : res(b))))
  fs.mkdirSync(path.dirname(destino), { recursive: true })
  fs.writeFileSync(destino, buf)
  return destino
}

/* ── Outlook clássico (COM) ───────────────────────────────────────── */

/** Cria/exibe/envia no Outlook clássico configurado na máquina. */
export async function emailOutlook(m: Mensagem, modo: Exclude<ModoEmail, "simular">, pastaTemp: string): Promise<string> {
  fs.mkdirSync(pastaTemp, { recursive: true })
  const payload = path.join(pastaTemp, `email-${Date.now()}.json`)
  fs.writeFileSync(payload, JSON.stringify({ remetente: m.de, para: m.para, cc: m.cc, assunto: m.assunto, corpoHtml: m.html, anexos: m.anexos, modo }), "utf8")
  const script = path.join(RAIZ, "scripts", "outlook-mail.ps1")
  return new Promise((resolve, reject) => {
    const ps = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-Payload", payload], { windowsHide: true })
    let out = ""
    let err = ""
    // Outlook sem conta configurada abre o assistente "Bem-vindo" e a chamada COM fica presa
    const timer = setTimeout(() => {
      ps.kill()
      reject(new Error("Outlook não respondeu em 90s. O Outlook clássico precisa estar configurado com a conta — o Novo Outlook não aceita automação."))
    }, 90_000)
    ps.stdout.on("data", (d) => (out += d.toString("utf8")))
    ps.stderr.on("data", (d) => (err += d.toString("utf8")))
    ps.on("error", reject)
    ps.on("close", (code) => {
      clearTimeout(timer)
      if (code === 0) resolve(out.trim().split(/\r?\n/).pop() ?? "OK")
      else reject(new Error(`Outlook: ${(err || out).trim().split(/\r?\n/).slice(0, 3).join(" ")}`))
    })
  })
}

/* ── pipeline ─────────────────────────────────────────────────────── */

export type OpcoesEmail = {
  modo: ModoEmail
  limite?: number
  filtro?: string
  pastas?: string[]
  /** sobrescreve destinatários (teste) */
  para?: string[]
  /** CNPJs com divergência CVM × Monday liberados pela pessoa */
  liberar?: string[]
}

const escHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

export async function executarEmail(cfg: Config, adm: AdministradoraCfg, opts: OpcoesEmail, job: Job) {
  if (!adm.canais.includes("email") || !adm.email) throw new Error(`${adm.nome} não recebe por e-mail (canais: ${adm.canais.join(", ")})`)
  const transporte = cfg.email.transporte
  const para = opts.para ?? adm.email.para
  const cc = opts.para ? [] : adm.email.cc ?? []
  if (opts.modo === "enviar" && !para.length) throw new Error(`${adm.id}: configure email.para antes de enviar`)
  if (opts.modo === "exibir" && transporte !== "outlook") throw new Error(`modo "exibir" só existe com transporte outlook — use --rascunho para gerar .eml`)
  if (transporte === "smtp" && opts.modo === "enviar") credSmtp(cfg) // falha cedo se faltar senha

  let arquivos = arquivosDaAdministradora(cfg, adm, opts.pastas)
  if (opts.filtro) arquivos = arquivos.filter((a) => a.nome.toLowerCase().includes(opts.filtro!.toLowerCase()))
  if (opts.limite) arquivos = arquivos.slice(0, opts.limite)
  job.total = arquivos.length

  // mesmo CNPJ em dois PDFs (cópia "_1" ou CNPJ errado): não manda nenhum dos dois até alguém escolher
  const porCnpj = new Map<string, number>()
  for (const a of arquivos) if (a.cnpj) porCnpj.set(a.cnpj, (porCnpj.get(a.cnpj) ?? 0) + 1)
  const duplicados = arquivos.filter((a) => a.cnpj && (porCnpj.get(a.cnpj) ?? 0) > 1)
  for (const a of duplicados) {
    const outros = arquivos.filter((x) => x.cnpj === a.cnpj && x !== a).map((x) => `${x.grupo}/${x.nome}`)
    job.registrar({ arquivo: `${a.grupo}/${a.nome}`, fundo: a.fundo, cnpj: a.cnpj, status: "DUPLICADO", detalhe: `Fora do e-mail — mesmo CNPJ em: ${outros.join(", ")}` })
  }
  arquivos = arquivos.filter((a) => !duplicados.includes(a))

  // conferência CVM × Monday: fundo de outro administrador/cliente não vai no e-mail
  const conf = await conferidorFresco(cfg, adm, opts.liberar)
  if (conf?.estado === "erro") {
    if (opts.modo !== "simular") throw new Error(`${conf.erro} — sem a conferência CVM × Monday nenhum e-mail foi gerado`)
    job.log(`⚠ Simulação sem a conferência CVM × Monday: ${conf.erro}`)
  }
  if (conf?.estado === "pronto") {
    const fora = arquivos.filter((a) => a.cnpj && !conf.veredicto(a.cnpj).ok && !conf.liberar.has(a.cnpj))
    for (const a of fora)
      job.registrar({ arquivo: `${a.grupo}/${a.nome}`, fundo: a.fundo, cnpj: a.cnpj, status: "DIVERGENTE", detalhe: `Fora do e-mail — ${textoVeredicto(conf.veredicto(a.cnpj!))}` })
    arquivos = arquivos.filter((a) => !fora.includes(a))
  }
  if (!arquivos.length) {
    job.log(`${adm.nome}: nenhum PDF para enviar`)
    return
  }

  const lotes = dividirEmLotes(arquivos, { maxBytes: cfg.email.maxMbPorEmail * 1024 * 1024 })
  job.log(
    `${adm.nome}: ${arquivos.length} PDF(s) em ${lotes.length} e-mail(s) de até ${cfg.email.maxMbPorEmail} MB — de ${cfg.email.remetente} para ${para.join(", ") || "(ninguém)"} — ${transporte} — modo ${opts.modo.toUpperCase()}`
  )

  for (let i = 0; i < lotes.length; i++) {
    if (job.cancelado) break
    const lote = lotes[i]
    const vars = {
      nome: adm.nome,
      trimestre: cfg.trimestre.rotulo,
      ref: cfg.trimestre.dataReferencia,
      parte: i + 1,
      partes: lotes.length,
      qtdArquivos: lote.length,
      lista: `<ul>${lote.map((a) => `<li>${escHtml(a.fundo)}</li>`).join("")}</ul>`,
    }
    const assunto = preencher(adm.email.assunto, vars)
    const mb = (lote.reduce((s, a) => s + a.tamanho, 0) / 1024 / 1024).toFixed(1)
    const rotulo = `e-mail ${i + 1}/${lotes.length} (~${mb} MB)`
    const registrarLote = (status: "PRONTO" | "EMAIL" | "ERRO", detalhe: string, destino?: string) => {
      for (const a of lote) job.registrar({ arquivo: `${a.grupo}/${a.nome}`, fundo: a.fundo, cnpj: a.cnpj, status, detalhe, destino })
    }
    if (opts.modo === "simular") {
      registrarLote("PRONTO", `${rotulo}: "${assunto}"`)
      continue
    }
    try {
      const nomeZip = nomeSeguro(`${adm.nome} - Relatórios CVM ${cfg.trimestre.rotulo} - Parte ${i + 1}.zip`)
      const zip = await criarZip(
        lote.map((a) => a.arquivo),
        path.join(job.dir, "zips", nomeZip),
        nomeZip.replace(/\.zip$/i, "")
      )
      const msg: Mensagem = { de: cfg.email.remetente, para, cc, assunto, html: preencher(adm.email.corpo, vars), anexos: [zip.caminho] }
      if (transporte === "outlook") {
        registrarLote("EMAIL", `${rotulo} — ${await emailOutlook(msg, opts.modo, job.dir)}`)
      } else if (opts.modo === "rascunho") {
        const eml = await gerarEml(msg, path.join(job.dir, "emails", nomeSeguro(`${String(i + 1).padStart(2, "0")} - ${assunto}.eml`)))
        registrarLote("EMAIL", `${rotulo} — rascunho .eml gerado (revisar antes de enviar)`, eml)
      } else {
        registrarLote("EMAIL", `${rotulo} — ${await enviarSmtp(cfg, msg)}`)
      }
    } catch (e) {
      registrarLote("ERRO", `${rotulo}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
}
