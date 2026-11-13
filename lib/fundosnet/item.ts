import type { AdministradoraCfg, Config } from "../config"
import type { StatusItem } from "../jobs"
import { nomesConferem } from "../protocolos"
import { FundoNaoEncontradoError, FundosNetClient, JaEnviadoError, formatarCnpj, type Anexo, type Entrega } from "./client"
import { registrarEntregaConhecida } from "./consulta"

/*
 * Um fundo no Fundos.NET, do começo ao fim — usado tanto pelo app no computador (que grava direto no Drive)
 * quanto pelo app publicado (que devolve o protocolo para o navegador gravar). Aqui não se toca em pasta nenhuma:
 * quem chama diz o que já existe (`local`) e faz o que o resultado pede (gravar protocolo, mover o PDF).
 */

export type ModoItemFnet = "simular" | "enviar" | "organizar"

export type ItemFnet = { nome: string; fundo: string; cnpj: string; tamanho: number; anexo: Anexo }

export type SituacaoLocal = {
  /** a pasta de protocolos já tem um PDF com este CNPJ */
  temProtocolo: boolean
  /** Publicados já tem um arquivo com o mesmo nome */
  publicadosTemNome: boolean
}

export type Protocolo = { bytes: Buffer; ext: ".pdf" | ".png" }

export type ResultadoItemFnet = {
  status: StatusItem
  detalhe: string
  entrega?: Entrega
  /** protocolo gerado agora (só quando a pasta ainda não tinha um) */
  protocolo?: Protocolo
  /** levar o PDF para Publicados */
  mover: boolean
  /** erro inesperado (vale um print da tela para investigar) */
  falhou?: boolean
}

export const LIMITE_KB = 5000

const semCnpjNoNome = (s: string) => s.replace(/^[\d./-]+\s*-\s*/, "").trim()

export async function processarItemFnet(
  fn: FundosNetClient,
  cfg: Config,
  adm: AdministradoraCfg,
  a: ItemFnet,
  modo: ModoItemFnet,
  o: { organizarJaEnviados?: boolean; local: SituacaoLocal; artefatos?: { dir: string; prefixo: string } }
): Promise<ResultadoItemFnet> {
  const ref = cfg.trimestre.dataReferencia
  const tipoRe = new RegExp(cfg.fundosnet.tipo, "i")
  try {
    // 1) já entregue? (consulta rápida em Documentos Enviados)
    const existente = await fn.buscarEntrega(a.cnpj, tipoRe, ref)
    if (existente) {
      registrarEntregaConhecida(adm.contaFundosnet!, ref, a.cnpj, existente)
      const diverge = nomesConferem(a.fundo, existente.denominacaoSocial)
        ? ""
        : ` ⚠ No Fundos.NET o CNPJ é de "${existente.denominacaoSocial.trim()}" — confira se foi entregue no fundo certo.`
      const detalhe = `Já entregue em ${existente.dataEntrega} (v${existente.versaoDocumento}, id ${existente.idDocumento})${diverge}`
      const organizar = modo === "organizar" || (modo === "enviar" && !!o.organizarJaEnviados)
      if (!organizar) return { status: "JA_ENVIADO", detalhe, entrega: existente, mover: false }
      const protocolo = o.local.temProtocolo ? undefined : await fn.protocolo(existente.idDocumento)
      // se Publicados já tem um arquivo com o mesmo nome, não cria "(2)": deixa na origem para alguém decidir
      if (o.local.publicadosTemNome)
        return { status: "JA_ENVIADO", detalhe: `${detalhe} — protocolo ok; Publicados já tem "${a.nome}", então o PDF ficou na origem`, entrega: existente, protocolo, mover: false }
      return { status: "JA_ENVIADO", detalhe: `${detalhe} — protocolo ok e PDF movido para Publicados`, entrega: existente, protocolo, mover: true }
    }
    if (modo === "organizar") return { status: "PRONTO", detalhe: "Ainda não entregue — mantido na pasta", mover: false }

    // 2) formulário
    await fn.abrirEnvioSimples()
    const nomeFnet = await fn.selecionarFundo(a.cnpj)
    const nomeDiverge = !nomesConferem(a.fundo, nomeFnet)
    if (nomeDiverge && modo === "enviar")
      return {
        status: "ERRO",
        detalhe: `NÃO ENVIADO: o arquivo diz "${a.fundo}", mas no Fundos.NET o CNPJ ${formatarCnpj(a.cnpj)} é "${semCnpjNoNome(nomeFnet)}". Confira o CNPJ no nome do PDF (ou se o fundo mudou de nome).`,
        mover: false,
      }
    await fn.selecionarDocumento({ categoria: cfg.fundosnet.categoria, tipo: cfg.fundosnet.tipo, especie: cfg.fundosnet.especie })
    await fn.preencherDataReferencia(ref)
    if (a.tamanho > LIMITE_KB * 1024) throw new Error(`PDF com ${Math.round(a.tamanho / 1024)} KB — limite do Fundos.NET é ${LIMITE_KB} KB`)
    await fn.anexar(a.anexo)
    const validacao = await fn.validar()
    const bloqueios = validacao.filter((v) => v.tipoErro !== "CONFIRMACAO")
    if (bloqueios.length) throw new Error(`Validação do site: ${bloqueios.map((b) => b.mensagem || b.campo).join("; ")}`)
    const avisos = validacao.map((v) => v.mensagem).filter(Boolean).join("; ")

    if (modo === "simular") {
      const alerta = nomeDiverge ? `⚠ Nome diverge: no Fundos.NET este CNPJ é "${semCnpjNoNome(nomeFnet)}" — o envio real será bloqueado. ` : ""
      return { status: "PRONTO", detalhe: alerta + (avisos ? `Validado. Site pedirá confirmação: ${avisos}` : "Validado pelo site — pronto para envio"), mover: false }
    }

    // 3) envio
    const resp = await fn.enviar(o.artefatos)
    // 4) confirmação em Documentos Enviados
    let entrega: Entrega | null = null
    for (let t = 0; t < 6 && !entrega; t++) {
      if (t) await fn.page.waitForTimeout(2500)
      entrega = await fn.buscarEntrega(a.cnpj, tipoRe, ref)
    }
    if (!entrega) {
      if (resp.temProtocolo) {
        // o site mostrou o protocolo na tela: a entrega aconteceu, só não apareceu ainda na listagem
        const num = resp.textoProtocolo.match(/Protocolo do Recebimento\s*([\w-]+)/i)?.[1]
        return {
          status: "ENVIADO",
          detalhe: `Protocolo exibido na tela${num ? ` (${num})` : ""}; ainda não aparece em Documentos Enviados — confira mais tarde`,
          protocolo: await fn.protocoloDaTela(),
          mover: true,
        }
      }
      throw new Error(`Enviado (HTTP ${resp.status}) mas não apareceu em Documentos Enviados — confira manualmente antes de reenviar. Resposta: ${resp.texto.slice(0, 160)}`)
    }
    registrarEntregaConhecida(adm.contaFundosnet!, ref, a.cnpj, entrega)
    // 5) protocolo (o PDF vai para Publicados)
    return {
      status: "ENVIADO",
      detalhe: `v${entrega.versaoDocumento} entregue em ${entrega.dataEntrega} (id ${entrega.idDocumento})`,
      entrega,
      protocolo: o.local.temProtocolo ? undefined : await fn.protocolo(entrega.idDocumento),
      mover: true,
    }
  } catch (e) {
    if (e instanceof JaEnviadoError) return { status: "JA_ENVIADO", detalhe: e.mensagem, mover: false }
    if (e instanceof FundoNaoEncontradoError) return { status: "FUNDO_NAO_ENCONTRADO", detalhe: e.message, mover: false }
    return { status: "ERRO", detalhe: (e instanceof Error ? e.message : String(e)).split("\n")[0], mover: false, falhou: true }
  }
}

/** Publicado sem protocolo na pasta: localiza a entrega e gera o protocolo que faltava. */
export async function protocoloDePublicado(fn: FundosNetClient, cfg: Config, a: { fundo: string; cnpj: string }): Promise<ResultadoItemFnet> {
  const ref = cfg.trimestre.dataReferencia
  try {
    const e = await fn.buscarEntrega(a.cnpj, new RegExp(cfg.fundosnet.tipo, "i"), ref)
    if (!e) return { status: "ERRO", detalhe: `Está em Publicados, mas o Fundos.NET não tem entrega de ${ref} para ${formatarCnpj(a.cnpj)} — confira se foi mesmo enviado`, mover: false }
    const diverge = nomesConferem(a.fundo, e.denominacaoSocial) ? "" : ` ⚠ No Fundos.NET o CNPJ é de "${e.denominacaoSocial.trim()}" — confira se foi entregue no fundo certo.`
    return {
      status: "JA_ENVIADO",
      detalhe: `Entregue em ${e.dataEntrega} (v${e.versaoDocumento}) — protocolo que faltava foi salvo${diverge}`,
      entrega: e,
      protocolo: await fn.protocolo(e.idDocumento),
      mover: false,
    }
  } catch (e) {
    return { status: "ERRO", detalhe: (e instanceof Error ? e.message : String(e)).split("\n")[0], mover: false, falhou: true }
  }
}
