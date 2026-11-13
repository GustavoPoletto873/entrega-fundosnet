import { jobsAtivos } from "@/lib/jobs"
import { exigirMesmaOrigem } from "@/lib/api"

export async function POST(req: Request, ctx: RouteContext<"/api/execucoes/[id]/cancelar">) {
  const bloqueio = exigirMesmaOrigem(req)
  if (bloqueio) return bloqueio
  const { id } = await ctx.params
  const job = jobsAtivos.get(id)
  if (!job || job.status !== "rodando") return Response.json({ erro: "Execução não está em andamento" }, { status: 409 })
  job.pedirCancelamento()
  return Response.json({ ok: true })
}
