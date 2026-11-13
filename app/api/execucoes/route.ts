import { listarHistorico } from "@/lib/jobs"
import { ErroPedido, iniciarExecucao, type PedidoExecucao } from "@/lib/servico"
import { erroJson, exigirMesmaOrigem } from "@/lib/api"

export async function GET() {
  return Response.json(listarHistorico(200))
}

export async function POST(req: Request) {
  const bloqueio = exigirMesmaOrigem(req)
  if (bloqueio) return bloqueio
  try {
    const pedido = (await req.json()) as PedidoExecucao
    const job = iniciarExecucao(pedido)
    return Response.json({ id: job.id }, { status: 201 })
  } catch (e) {
    return erroJson(e, e instanceof ErroPedido ? 400 : 500)
  }
}
