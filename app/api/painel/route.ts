import type { NextRequest } from "next/server"
import { montarPainel } from "@/lib/servico"
import { erroJson } from "@/lib/api"
import { noRetrato, origemPermitida, validarRetrato } from "@/lib/nuvem/pedido"

export async function GET(req: NextRequest) {
  try {
    // ?forcar=1 ignora o cache curto da situação dos boards do Monday
    return Response.json(await montarPainel(req.nextUrl.searchParams.get("forcar") === "1"))
  } catch (e) {
    return erroJson(e)
  }
}

/** App publicado: o navegador manda o retrato das pastas do Drive e o painel é montado sobre ele. */
export async function POST(req: NextRequest) {
  const bloqueio = origemPermitida(req)
  if (bloqueio) return bloqueio
  try {
    const { retrato } = (await req.json()) as { retrato: unknown }
    const r = validarRetrato(retrato)
    const forcar = req.nextUrl.searchParams.get("forcar") === "1"
    return Response.json(await noRetrato(r, () => montarPainel(forcar)))
  } catch (e) {
    return erroJson(e)
  }
}
