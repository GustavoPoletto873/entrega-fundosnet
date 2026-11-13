import { administradora, carregarConfig } from "@/lib/config"
import { erroJson, exigirMesmaOrigem } from "@/lib/api"
import { MondayClient } from "@/lib/monday"
import { prepararLinhaPacote } from "@/lib/pacote"

export const maxDuration = 60

/** App publicado: acha/cria a linha "📦" do zip no board EXT e esvazia o zip anterior (o navegador anexa o novo em seguida). */
export async function POST(req: Request) {
  const bloqueio = exigirMesmaOrigem(req)
  if (bloqueio) return bloqueio
  try {
    const { adm: id, linha, confirmacao } = (await req.json()) as { adm: string; linha: string; confirmacao?: string }
    if (confirmacao !== "ENVIAR") return erroJson(new Error("Anexar o pacote exige a confirmação ENVIAR"), 400)
    const cfg = carregarConfig()
    const adm = administradora(cfg, id)
    if (!adm.canais.includes("pacote")) return erroJson(new Error(`${adm.nome} não usa pacote`), 400)
    return Response.json(await prepararLinhaPacote(MondayClient.doEnv(), cfg, adm, linha))
  } catch (e) {
    return erroJson(e)
  }
}
