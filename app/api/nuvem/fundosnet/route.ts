import { administradora, carregarConfig } from "@/lib/config"
import { erroJson } from "@/lib/api"
import { loadSecrets } from "@/lib/secrets"
import type { PedidoItemFnet, RespostaItemFnet } from "@/lib/nuvem/comum"
import { arquivoDoFormulario, origemPermitida } from "@/lib/nuvem/pedido"

// um fundo: formulário + envio + confirmação + protocolo costuma levar 20–60 s
export const maxDuration = 300

/**
 * App publicado: um fundo por requisição no Fundos.NET (Chromium no servidor, sessão reaproveitada).
 * Não toca no Drive: devolve o protocolo e diz se o PDF deve ir para Publicados — o navegador faz isso.
 */
export async function POST(req: Request) {
  const bloqueio = origemPermitida(req)
  if (bloqueio) return bloqueio
  try {
    const form = await req.formData()
    const p = JSON.parse(String(form.get("pedido") ?? "{}")) as PedidoItemFnet & { confirmacao?: string }
    const cfg = carregarConfig()
    const adm = administradora(cfg, p.adm)
    if (!adm.canais.includes("fundosnet")) return erroJson(new Error(`${adm.nome} não é entregue pelo Fundos.NET`), 400)
    if (!["simular", "enviar", "organizar"].includes(p.modo)) return erroJson(new Error(`Modo inválido: ${p.modo}`), 400)
    if (p.modo === "enviar" && p.confirmacao !== "ENVIAR") return erroJson(new Error("Envio real exige a confirmação ENVIAR"), 400)
    if (!/^\d{14}$/.test(p.cnpj ?? "")) return erroJson(new Error("CNPJ inválido"), 400)
    const cred = loadSecrets().fundosnet[adm.contaFundosnet!]
    if (!cred) return erroJson(new Error(`Credencial do Fundos.NET (${adm.contaFundosnet}) não configurada no servidor`), 500)

    const precisaPdf = p.acao === "enviar" && p.modo !== "organizar"
    const pdf = precisaPdf ? await arquivoDoFormulario(form) : null
    if (precisaPdf && !pdf) return erroJson(new Error("PDF não recebido"), 400)

    // Playwright/Chromium só são carregados aqui
    const { comFundosNet } = await import("@/lib/fundosnet/sessao")
    const { processarItemFnet, protocoloDePublicado } = await import("@/lib/fundosnet/item")
    const { resultado: r, logs } = await comFundosNet(adm.contaFundosnet!, cred, (fn) =>
      p.acao === "protocolo"
        ? protocoloDePublicado(fn, cfg, { fundo: p.fundo, cnpj: p.cnpj })
        : processarItemFnet(
            fn,
            cfg,
            adm,
            { nome: p.nome, fundo: p.fundo, cnpj: p.cnpj, tamanho: pdf?.bytes.length ?? p.tamanho, anexo: { nome: p.nome, bytes: pdf?.bytes ?? Buffer.alloc(0) } },
            p.modo,
            { organizarJaEnviados: p.organizarJaEnviados, local: { temProtocolo: p.temProtocolo, publicadosTemNome: p.publicadosTemNome } }
          )
    )
    const resposta: RespostaItemFnet = {
      status: r.status,
      detalhe: r.detalhe,
      mover: r.mover,
      protocolo: r.protocolo ? { base64: r.protocolo.bytes.toString("base64"), ext: r.protocolo.ext } : undefined,
      logs,
    }
    return Response.json(resposta)
  } catch (e) {
    return erroJson(e)
  }
}
