import { carregarConfig } from "@/lib/config"
import { erroJson } from "@/lib/api"

/** Lista leve das administradoras (para a personalização de cores). */
export async function GET() {
  try {
    return Response.json(carregarConfig().administradoras.map((a) => ({ id: a.id, nome: a.nome })))
  } catch (e) {
    return erroJson(e)
  }
}
