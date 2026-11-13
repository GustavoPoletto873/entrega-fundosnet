import { lerItens, lerLogs, lerResumo } from "@/lib/jobs"
import { caminhoArquivoJob } from "@/lib/jobs"

export async function GET(_req: Request, ctx: RouteContext<"/api/execucoes/[id]">) {
  const { id } = await ctx.params
  const resumo = lerResumo(id)
  if (!resumo) return Response.json({ erro: "Execução não encontrada" }, { status: 404 })
  return Response.json({
    resumo,
    itens: lerItens(id),
    logs: lerLogs(id),
    arquivos: { csv: !!caminhoArquivoJob(id, "resultado.csv"), semPdf: !!caminhoArquivoJob(id, "itens-sem-pdf.csv") },
  })
}
