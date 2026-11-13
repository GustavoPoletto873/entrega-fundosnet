import fs from "node:fs"
import path from "node:path"
import { listarPdfs, moverSemSobrescrever, caminhoLivre, acharPdfComCnpj, type ArquivoCvm } from "../arquivos"
import { nomeProtocoloPadrao, resolverPasta, type AdministradoraCfg, type Config } from "../config"
import type { Job } from "../jobs"
import { loadSecrets } from "../secrets"
import { FundosNetClient, FundoNaoEncontradoError, JaEnviadoError, formatarCnpj, type Entrega } from "./client"
import { registrarEntregaConhecida } from "./consulta"
import { conferirProtocolos, nomesConferem } from "../protocolos"

/**
 * simular   — confere e preenche o formulário, sem enviar
 * enviar    — entrega à CVM o que ainda não foi entregue
 * organizar — NÃO envia nada: para o que já foi entregue (inclusive por outra pessoa), salva o protocolo e move o PDF para Publicados
 */
export type ModoFnet = "simular" | "enviar" | "organizar"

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
}

const LIMITE_KB = 5000

export function arquivosDaAdministradora(cfg: Config, adm: AdministradoraCfg, pastas?: string[]): ArquivoCvm[] {
  return (pastas ?? adm.pastas.origem).flatMap((p) => listarPdfs(resolverPasta(cfg, p)))
}

export async function executarFundosNet(cfg: Config, adm: AdministradoraCfg, opts: OpcoesFnet, job: Job) {
  if (!adm.canais.includes("fundosnet")) throw new Error(`${adm.nome} não é entregue pelo Fundos.NET (canais: ${adm.canais.join(", ")})`)
  const cred = loadSecrets().fundosnet[adm.contaFundosnet!]
  if (!cred) throw new Error(`Credencial FUNDOSNET_${adm.contaFundosnet}_USER/_PASS ausente no .env.local`)
  if (opts.modo !== "simular" && (!adm.pastas.publicados || !adm.pastas.protocolos))
    throw new Error(`${adm.id}: configure pastas.publicados e pastas.protocolos antes de enviar/organizar`)

  const ref = cfg.trimestre.dataReferencia
  const tipoRe = new RegExp(cfg.fundosnet.tipo, "i")
  let arquivos = arquivosDaAdministradora(cfg, adm, opts.pastas)
  const filtrar = (lista: ArquivoCvm[]) => {
    if (!opts.filtro) return lista
    const f = opts.filtro.toLowerCase().replace(/[./-]/g, "")
    return lista.filter((a) => a.nome.toLowerCase().includes(opts.filtro!.toLowerCase()) || (a.cnpj ?? "").includes(f))
  }
  arquivos = filtrar(arquivos)
  if (opts.limite) arquivos = arquivos.slice(0, opts.limite)
  // organizar também completa os protocolos que faltam para o que já está em Publicados
  const semProtocolo = opts.modo === "organizar" && !opts.pastas ? filtrar(conferirProtocolos(cfg, adm)?.faltando ?? []) : []
  job.total = arquivos.length + semProtocolo.length
  job.log(
    `${adm.nome}: ${arquivos.length} PDF(s) a enviar${semProtocolo.length ? ` + ${semProtocolo.length} publicado(s) sem protocolo` : ""} — referência ${ref} — modo ${opts.modo.toUpperCase()}`
  )
  if (!job.total) return

  const contagemCnpj = new Map<string, number>()
  for (const a of arquivos) if (a.cnpj) contagemCnpj.set(a.cnpj, (contagemCnpj.get(a.cnpj) ?? 0) + 1)

  const artefatos = path.join(job.dir, "artefatos")
  const fn = await FundosNetClient.launch({ headless: !opts.visivel, channel: cfg.fundosnet.navegador }, job.log)
  try {
    await fn.login(cred)
    let n = 0
    for (const a of arquivos) {
      if (job.cancelado) break
      n++
      const base = { arquivo: a.nome, fundo: a.fundo, cnpj: a.cnpj }
      if (!a.cnpj) {
        job.registrar({ ...base, status: "SEM_CNPJ", detalhe: "Renomeie o arquivo incluindo o CNPJ (14 dígitos)" })
        continue
      }
      if ((contagemCnpj.get(a.cnpj) ?? 0) > 1) {
        job.registrar({ ...base, status: "DUPLICADO", detalhe: `Mais de um PDF para ${formatarCnpj(a.cnpj)} — mantenha só um na pasta` })
        continue
      }
      job.log(`[${n}/${arquivos.length}] ${a.fundo} (${formatarCnpj(a.cnpj)})`)
      try {
        // 1) já entregue? (consulta rápida em Documentos Enviados)
        const existente = await fn.buscarEntrega(a.cnpj, tipoRe, ref)
        if (existente) {
          registrarEntregaConhecida(adm.contaFundosnet!, ref, a.cnpj, existente)
          await registrarJaEnviado(cfg, adm, opts, fn, job, a, existente)
          continue
        }
        if (opts.modo === "organizar") {
          job.registrar({ ...base, status: "PRONTO", detalhe: "Ainda não entregue — mantido na pasta" })
          continue
        }
        // 2) formulário
        await fn.abrirEnvioSimples()
        const nomeFnet = await fn.selecionarFundo(a.cnpj)
        const nomeDiverge = !nomesConferem(a.fundo, nomeFnet)
        if (nomeDiverge && opts.modo === "enviar") {
          job.registrar({
            ...base,
            status: "ERRO",
            detalhe: `NÃO ENVIADO: o arquivo diz "${a.fundo}", mas no Fundos.NET o CNPJ ${formatarCnpj(a.cnpj)} é "${nomeFnet.replace(/^[\d./-]+\s*-\s*/, "")}". Confira o CNPJ no nome do PDF (ou se o fundo mudou de nome).`,
          })
          continue
        }
        await fn.selecionarDocumento({ categoria: cfg.fundosnet.categoria, tipo: cfg.fundosnet.tipo, especie: cfg.fundosnet.especie })
        await fn.preencherDataReferencia(ref)
        if (a.tamanho > LIMITE_KB * 1024) throw new Error(`PDF com ${Math.round(a.tamanho / 1024)} KB — limite do Fundos.NET é ${LIMITE_KB} KB`)
        await fn.anexar(a.arquivo)
        const validacao = await fn.validar()
        const bloqueios = validacao.filter((v) => v.tipoErro !== "CONFIRMACAO")
        if (bloqueios.length) throw new Error(`Validação do site: ${bloqueios.map((b) => b.mensagem || b.campo).join("; ")}`)
        const avisos = validacao.map((v) => v.mensagem).filter(Boolean).join("; ")

        if (opts.modo === "simular") {
          const alerta = nomeDiverge ? `⚠ Nome diverge: no Fundos.NET este CNPJ é "${nomeFnet.replace(/^[\d./-]+\s*-\s*/, "")}" — o envio real será bloqueado. ` : ""
          job.registrar({ ...base, status: "PRONTO", detalhe: alerta + (avisos ? `Validado. Site pedirá confirmação: ${avisos}` : "Validado pelo site — pronto para envio") })
          continue
        }

        // 3) envio
        const prefixo = String(n).padStart(3, "0")
        const resp = await fn.enviar(artefatos, prefixo)
        // 4) confirmação em Documentos Enviados
        let entrega: Entrega | null = null
        for (let t = 0; t < 6 && !entrega; t++) {
          if (t) await fn.page.waitForTimeout(2500)
          entrega = await fn.buscarEntrega(a.cnpj, tipoRe, ref)
        }
        if (!entrega) {
          if (resp.temProtocolo) {
            // o site mostrou o protocolo na tela: a entrega aconteceu, só não apareceu ainda na listagem
            const protocolo = await fn.salvarProtocoloDaTela(caminhoLivre(resolverPasta(cfg, adm.pastas.protocolos!), nomeProtocolo(cfg, adm, a)))
            const destino = moverSemSobrescrever(a.arquivo, resolverPasta(cfg, adm.pastas.publicados!))
            const num = resp.textoProtocolo.match(/Protocolo do Recebimento\s*([\w-]+)/i)?.[1]
            job.registrar({
              ...base,
              status: "ENVIADO",
              detalhe: `Protocolo exibido na tela${num ? ` (${num})` : ""}; ainda não aparece em Documentos Enviados — confira mais tarde`,
              protocolo,
              destino,
            })
            continue
          }
          throw new Error(
            `Enviado (HTTP ${resp.status}) mas não apareceu em Documentos Enviados — confira manualmente antes de reenviar. Resposta: ${resp.texto.slice(0, 160)}`
          )
        }
        registrarEntregaConhecida(adm.contaFundosnet!, ref, a.cnpj, entrega)
        // 5) protocolo + mover PDF
        const protocolo = await salvarProtocolo(cfg, adm, fn, a, entrega)
        const destino = moverSemSobrescrever(a.arquivo, resolverPasta(cfg, adm.pastas.publicados!))
        job.registrar({
          ...base,
          status: "ENVIADO",
          detalhe: `v${entrega.versaoDocumento} entregue em ${entrega.dataEntrega} (id ${entrega.idDocumento})`,
          protocolo,
          destino,
        })
        await fn.page.waitForTimeout(cfg.fundosnet.pausaEntreEnviosMs)
      } catch (e) {
        if (e instanceof JaEnviadoError) {
          job.registrar({ ...base, status: "JA_ENVIADO", detalhe: e.mensagem })
        } else if (e instanceof FundoNaoEncontradoError) {
          job.registrar({ ...base, status: "FUNDO_NAO_ENCONTRADO", detalhe: e.message })
        } else {
          const msg = e instanceof Error ? e.message : String(e)
          job.registrar({ ...base, status: "ERRO", detalhe: msg.split("\n")[0] })
          await fn.screenshot(path.join(artefatos, `${String(n).padStart(3, "0")}-erro.png`)).catch(() => {})
        }
      }
    }

    // protocolos que faltam em Publicados (o "Imprimir → salvar PDF → 0.Protocolos" feito à mão)
    for (const a of semProtocolo) {
      if (job.cancelado) break
      const base = { arquivo: `Publicados/${a.nome}`, fundo: a.fundo, cnpj: a.cnpj }
      if (!a.cnpj) {
        job.registrar({ ...base, status: "SEM_CNPJ", detalhe: "Publicado sem CNPJ no nome — não dá para localizar a entrega; gere o protocolo manualmente" })
        continue
      }
      try {
        const e = await fn.buscarEntrega(a.cnpj, tipoRe, ref)
        if (!e) {
          job.registrar({ ...base, status: "ERRO", detalhe: `Está em Publicados, mas o Fundos.NET não tem entrega de ${ref} para ${formatarCnpj(a.cnpj)} — confira se foi mesmo enviado` })
          continue
        }
        const protocolo = await salvarProtocolo(cfg, adm, fn, a, e)
        const diverge = nomesConferem(a.fundo, e.denominacaoSocial) ? "" : ` ⚠ No Fundos.NET o CNPJ é de "${e.denominacaoSocial.trim()}" — confira se foi entregue no fundo certo.`
        job.registrar({ ...base, status: "JA_ENVIADO", detalhe: `Entregue em ${e.dataEntrega} (v${e.versaoDocumento}) — protocolo que faltava foi salvo${diverge}`, protocolo })
      } catch (e) {
        job.registrar({ ...base, status: "ERRO", detalhe: (e instanceof Error ? e.message : String(e)).split("\n")[0] })
      }
    }
  } finally {
    await fn.close()
  }
}

async function registrarJaEnviado(
  cfg: Config,
  adm: AdministradoraCfg,
  opts: OpcoesFnet,
  fn: FundosNetClient,
  job: Job,
  a: ArquivoCvm,
  e: Entrega
) {
  const base = { arquivo: a.nome, fundo: a.fundo, cnpj: a.cnpj }
  const diverge = nomesConferem(a.fundo, e.denominacaoSocial) ? "" : ` ⚠ No Fundos.NET o CNPJ é de "${e.denominacaoSocial.trim()}" — confira se foi entregue no fundo certo.`
  const detalhe = `Já entregue em ${e.dataEntrega} (v${e.versaoDocumento}, id ${e.idDocumento})${diverge}`
  const organizar = opts.modo === "organizar" || (opts.modo === "enviar" && opts.organizarJaEnviados)
  if (!organizar || !adm.pastas.protocolos || !adm.pastas.publicados) {
    job.registrar({ ...base, status: "JA_ENVIADO", detalhe })
    return
  }
  const protocolo = await salvarProtocolo(cfg, adm, fn, a, e)
  const pastaPub = resolverPasta(cfg, adm.pastas.publicados)
  // se Publicados já tem um arquivo com o mesmo nome, não cria "(2)": deixa na origem para alguém decidir
  if (fs.existsSync(path.join(/*turbopackIgnore: true*/ pastaPub, a.nome))) {
    job.registrar({ ...base, status: "JA_ENVIADO", detalhe: `${detalhe} — protocolo ok; Publicados já tem "${a.nome}", então o PDF ficou na origem`, protocolo })
    return
  }
  const destino = moverSemSobrescrever(a.arquivo, pastaPub)
  job.registrar({ ...base, status: "JA_ENVIADO", detalhe: `${detalhe} — protocolo ok e PDF movido para Publicados`, protocolo, destino })
}

/** Nome padrão do protocolo: "{CNPJ}_Informes_Periódicos_-_Informe_Trimestral_09-2026.pdf" (config.nomes.protocolo) */
export function nomeProtocolo(cfg: Config, _adm: AdministradoraCfg, a: Pick<ArquivoCvm, "cnpj">) {
  return nomeProtocoloPadrao(cfg, a.cnpj ?? "")
}

/** Salva o protocolo oficial — a não ser que a pasta (ou subpastas, ex.: "Anexados") já tenha um para esse CNPJ. */
async function salvarProtocolo(cfg: Config, adm: AdministradoraCfg, fn: FundosNetClient, a: ArquivoCvm, e: Entrega) {
  const pasta = resolverPasta(cfg, adm.pastas.protocolos!)
  const jaTem = a.cnpj ? acharPdfComCnpj(pasta, a.cnpj) : null
  if (jaTem) return jaTem
  return fn.salvarProtocolo(e.idDocumento, caminhoLivre(pasta, nomeProtocolo(cfg, adm, a)))
}
