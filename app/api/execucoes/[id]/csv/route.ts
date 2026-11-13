import fs from "node:fs"
import type { NextRequest } from "next/server"
import { caminhoArquivoJob } from "@/lib/jobs"

export async function GET(req: NextRequest, ctx: RouteContext<"/api/execucoes/[id]/csv">) {
  const { id } = await ctx.params
  const qual = req.nextUrl.searchParams.get("arquivo") === "sem-pdf" ? "itens-sem-pdf.csv" : "resultado.csv"
  const p = caminhoArquivoJob(id, qual)
  if (!p) return Response.json({ erro: "Arquivo ainda não existe (a execução terminou?)" }, { status: 404 })
  return new Response(fs.readFileSync(p), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${id}-${qual}"`,
    },
  })
}
