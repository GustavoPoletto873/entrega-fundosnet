import { carregarConfig } from "@/lib/config"
import { erroJson } from "@/lib/api"
import { MondayClient, invalidarStatusMonday } from "@/lib/monday"
import { invalidarStatusInterno } from "@/lib/interno"
import { arquivoDoFormulario, origemPermitida } from "@/lib/nuvem/pedido"

// zips do pacote podem ter dezenas de MB
export const maxDuration = 300

/** App publicado: anexa um arquivo (vindo do navegador) numa coluna de arquivo do Monday. */
export async function POST(req: Request) {
  const bloqueio = origemPermitida(req)
  if (bloqueio) return bloqueio
  try {
    const form = await req.formData()
    const itemId = String(form.get("itemId") ?? "")
    const coluna = String(form.get("coluna") ?? "")
    const nome = String(form.get("nome") ?? "")
    const boardId = Number(form.get("boardId") ?? 0)
    if (!/^\d+$/.test(itemId) || !nome) return erroJson(new Error("Pedido incompleto"), 400)
    if (form.get("confirmacao") !== "ENVIAR") return erroJson(new Error("Anexar no Monday exige a confirmação ENVIAR"), 400)

    // só as colunas de arquivo que a ferramenta usa
    const cfg = carregarConfig()
    const int = cfg.monday.interno
    const permitidas = [cfg.monday.colunaArquivo, int?.colunaProtocolo, int?.colunaRelatorio].filter(Boolean)
    if (!permitidas.includes(coluna)) return erroJson(new Error(`Coluna não permitida: ${coluna}`), 400)

    const arq = await arquivoDoFormulario(form)
    if (!arq) return erroJson(new Error("Arquivo não recebido"), 400)
    const id = await MondayClient.doEnv().anexar(itemId, coluna, arq.bytes, nome)
    if (int && (coluna === int.colunaProtocolo || coluna === int.colunaRelatorio)) invalidarStatusInterno()
    if (boardId) invalidarStatusMonday(boardId)
    return Response.json({ ok: true, id })
  } catch (e) {
    return erroJson(e)
  }
}
