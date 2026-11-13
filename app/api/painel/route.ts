import type { NextRequest } from "next/server"
import { montarPainel } from "@/lib/servico"
import { erroJson } from "@/lib/api"

export async function GET(req: NextRequest) {
  try {
    // ?forcar=1 ignora o cache curto da situação dos boards do Monday
    return Response.json(await montarPainel(req.nextUrl.searchParams.get("forcar") === "1"))
  } catch (e) {
    return erroJson(e)
  }
}
