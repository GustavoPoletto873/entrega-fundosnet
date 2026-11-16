import fs from "node:fs"
import path from "node:path"
import { arquivosDaAdministradora, moverSemSobrescrever, caminhoLivre, acharPdfComCnpj, cnpjsRepetidos, filtrarArquivos, type ArquivoCvm } from "../arquivos"
import { nomeProtocoloPadrao, resolverPasta, type AdministradoraCfg, type Config } from "../config"
import type { Job } from "../jobs"
import { loadSecrets } from "../secrets"
import { FundosNetClient, formatarCnpj } from "./client"
import { processarItemFnet, protocoloDePublicado, type ModoItemFnet, type Protocolo } from "./item"
import { conferirProtocolos } from "../protocolos"
import { conferidorDaExecucao, lerLiberados, textoVeredicto, type Veredicto } from "../conferencia"

/**
 * simular   — confere e preenche o formulário, sem enviar
 * enviar    — entrega à CVM o que ainda não foi entregue
 * organizar — NÃO envia nada: para o que já foi entregue (inclusive por outra pessoa), salva o protocolo e move o PDF para Publicados
 */
export type ModoFnet = ModoItemFnet

export type OpcoesFnet = {
  modo: ModoFnet
  /** processa no máximo N arquivos */
  limite?: number
  /** só arquivos cujo nome/CNPJ contém este texto */
  filtro?: string
  /** sobrescreve as pastas de origem da config (ex.: testes) */
  pastas?: string[]
  /** navegador visível (debug). Protocolos viram PNG. */
  visivel?: boolean
  /** para os já entregues: baixa o protocolo e move o PDF para Publicados (modo enviar) */
  organizarJaEnviados?: boolean
  /** CNPJs com divergência CVM × Monday que a pessoa liberou para enviar mesmo assim */
  liberar?: string[]
}

// mantido aqui por compatibilidade (CLI); a implementação mora em ../arquivos
export { arquivosDaAdministradora }

export async function executarFundosNet(cfg: Config, adm: AdministradoraCfg, opts: OpcoesFnet, job: Job) {
  if (!adm.canais.includes("fundosnet")) throw new Error(`${adm.nome} não é entregue pelo Fundos.NET (canais: ${adm.canais.join(", ")})`)
  const cred = loadSecrets().fundosnet[adm.contaFundosnet!]
  if (!cred) throw new Error(`Credencial FUNDOSNET_${adm.contaFundosnet}_USER/_PASS ausente no .env.local`)
  if (opts.modo !== "simular" && (!adm.pastas.publicados || !adm.pastas.protocolos))
    throw new Error(`${adm.id}: configure pastas.publicados e pastas.protocolos antes de enviar/organizar`)

  let arquivos = filtrarArquivos(arquivosDaAdministradora(cfg, adm, opts.pastas), opts.filtro)
  if (opts.limite) arquivos = arquivos.slice(0, opts.limite)
  // organizar também completa os protocolos que faltam para o que já está em Publicados
  const semProtocolo = opts.modo === "organizar" && !opts.pastas ? filtrarArquivos(conferirProtocolos(cfg, adm)?.faltando ?? [], opts.filtro) : []
  job.total = arquivos.length + semProtocolo.length
  job.log(
    `${adm.nome}: ${arquivos.length} PDF(s) a enviar${semProtocolo.length ? ` + ${semProtocolo.length} publicado(s) sem protocolo` : ""} — referência ${cfg.trimestre.dataReferencia} — modo ${opts.modo.toUpperCase()}`
  )
  if (!job.total) return

  // conferência CVM × Monday antes de publicar (Organizar não envia nada: não precisa)
  let conferir: ((cnpj: string) => Veredicto) | null = null
  if (opts.modo !== "organizar" && arquivos.length) {
    try {
      conferir = await conferidorDaExecucao(cfg, adm)
      if (conferir) job.log("Conferência CVM × Monday: cadastro da CVM e quadro interno lidos agora")
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e)
      if (opts.modo === "enviar") throw new Error(`${m} — sem a conferência CVM × Monday nada foi enviado`)
      job.log(`⚠ Simulação sem a conferência CVM × Monday: ${m}`)
    }
  }
  const liberados = lerLiberados(opts.liberar)

  const repetidos = cnpjsRepetidos(arquivos)
  const pastaProt = adm.pastas.protocolos ? resolverPasta(cfg, adm.pastas.protocolos) : null
  const pastaPub = adm.pastas.publicados ? resolverPasta(cfg, adm.pastas.publicados) : null
  const gravarProtocolo = (cnpj: string, p: Protocolo) => {
    const destino = caminhoLivre(pastaProt!, nomeProtocoloPadrao(cfg, cnpj).replace(/\.pdf$/i, p.ext))
    fs.writeFileSync(destino, p.bytes)
    return destino
  }

  // primeiro o que não precisa do Fundos.NET (sem CNPJ, duplicado, divergente): se nada sobrar, nem abre o navegador
  type Item = { a: (typeof arquivos)[number] & { cnpj: string }; v?: Veredicto }
  const fila: Item[] = []
  for (const a of arquivos) {
    const base = { arquivo: a.nome, fundo: a.fundo, cnpj: a.cnpj }
    if (!a.cnpj) {
      job.registrar({ ...base, status: "SEM_CNPJ", detalhe: "Renomeie o arquivo incluindo o CNPJ (14 dígitos)" })
      continue
    }
    if (repetidos.has(a.cnpj)) {
      job.registrar({ ...base, status: "DUPLICADO", detalhe: `Mais de um PDF para ${formatarCnpj(a.cnpj)} — mantenha só um na pasta` })
      continue
    }
    const v = conferir?.(a.cnpj)
    if (v && !v.ok && !liberados.has(a.cnpj)) {
      job.registrar({ ...base, status: "DIVERGENTE", detalhe: `Não ${opts.modo === "enviar" ? "enviado" : "seria enviado"}: ${textoVeredicto(v)}` })
      continue
    }
    fila.push({ a: a as Item["a"], v })
  }
  if (!fila.length && !semProtocolo.length) {
    job.log("Nada para levar ao Fundos.NET")
    return
  }

  const artefatos = path.join(job.dir, "artefatos")
  const fn = await FundosNetClient.launch({ headless: !opts.visivel, channel: cfg.fundosnet.navegador }, job.log)
  try {
    await fn.login(cred)
    let n = 0
    for (const { a, v } of fila) {
      if (job.cancelado) break
      n++
      const base = { arquivo: a.nome, fundo: a.fundo, cnpj: a.cnpj }
      job.log(`[${n}/${fila.length}] ${a.fundo} (${formatarCnpj(a.cnpj)})${v && !v.ok ? ` — liberado apesar da divergência: ${v.motivos.join(" · ")}` : ""}`)
      const prefixo = String(n).padStart(3, "0")
      const existente = pastaProt ? acharPdfComCnpj(pastaProt, a.cnpj) : null
      const r = await processarItemFnet(fn, cfg, adm, { nome: a.nome, fundo: a.fundo, cnpj: a.cnpj, tamanho: a.tamanho, anexo: a.arquivo }, opts.modo, {
        organizarJaEnviados: opts.organizarJaEnviados,
        local: { temProtocolo: !!existente, publicadosTemNome: !!pastaPub && fs.existsSync(path.join(/*turbopackIgnore: true*/ pastaPub, a.nome)) },
        artefatos: { dir: artefatos, prefixo },
      })
      const protocolo = r.protocolo ? gravarProtocolo(a.cnpj, r.protocolo) : r.status === "ENVIADO" || r.mover ? (existente ?? undefined) : undefined
      const destino = r.mover && pastaPub ? moverSemSobrescrever(a.arquivo, pastaPub) : undefined
      const obs = v ? [...(v.ok ? [] : ["liberado apesar da divergência CVM × Monday"]), ...v.avisos].join(" · ") : ""
      job.registrar({ ...base, status: r.status, detalhe: obs ? `${r.detalhe} ⚠ ${obs}` : r.detalhe, protocolo, destino })
      if (r.falhou) await fn.screenshot(path.join(artefatos, `${prefixo}-erro.png`)).catch(() => {})
      if (r.status === "ENVIADO") await fn.page.waitForTimeout(cfg.fundosnet.pausaEntreEnviosMs)
    }

    // protocolos que faltam em Publicados (o "Imprimir → salvar PDF → 0.Protocolos" feito à mão)
    for (const a of semProtocolo) {
      if (job.cancelado) break
      const base = { arquivo: `Publicados/${a.nome}`, fundo: a.fundo, cnpj: a.cnpj }
      if (!a.cnpj) {
        job.registrar({ ...base, status: "SEM_CNPJ", detalhe: "Publicado sem CNPJ no nome — não dá para localizar a entrega; gere o protocolo manualmente" })
        continue
      }
      const r = await protocoloDePublicado(fn, cfg, { fundo: a.fundo, cnpj: a.cnpj })
      job.registrar({ ...base, status: r.status, detalhe: r.detalhe, protocolo: r.protocolo ? gravarProtocolo(a.cnpj, r.protocolo) : undefined })
    }
  } finally {
    await fn.close()
  }
}

/** Nome padrão do protocolo: "{CNPJ}_Informes_Periódicos_-_Informe_Trimestral_09-2026.pdf" (config.nomes.protocolo) */
export function nomeProtocolo(cfg: Config, _adm: AdministradoraCfg, a: Pick<ArquivoCvm, "cnpj">) {
  return nomeProtocoloPadrao(cfg, a.cnpj ?? "")
}
