import { carregarConfig } from "@/lib/config"
import { invalidarCobertura } from "@/lib/cobertura"
import { desfazerMovimento, moverArquivos, type Movimento } from "@/lib/mover"
import { erroJson, exigirMesmaOrigem } from "@/lib/api"
import { naVercel } from "@/lib/rede"

/**
 * No computador: move PDFs para a pasta certa (ou a escolhida) — `{ movimentos: [{ de, para }] }`, caminhos
 * relativos à pasta do trimestre — ou desfaz um lote — `{ desfazer: id }`. Destino só pode ser uma pasta de
 * relatórios configurada ou uma subpasta "de lado" (_fora da entrega, _substituídos); nunca sobrescreve.
 * No app publicado quem move é o navegador (o servidor não enxerga o Drive).
 */
export async function POST(req: Request) {
  const bloqueio = exigirMesmaOrigem(req)
  if (bloqueio) return bloqueio
  try {
    if (naVercel()) return Response.json({ erro: "No app publicado quem move é o navegador" }, { status: 400 })
    const corpo = (await req.json()) as { movimentos?: Movimento[]; desfazer?: string }
    const cfg = carregarConfig()
    let r
    if (corpo.desfazer) r = desfazerMovimento(cfg, String(corpo.desfazer))
    else {
      if (!Array.isArray(corpo.movimentos) || !corpo.movimentos.length) return Response.json({ erro: "Nada para mover" }, { status: 400 })
      if (corpo.movimentos.length > 200) return Response.json({ erro: "No máximo 200 arquivos por vez" }, { status: 400 })
      r = moverArquivos(cfg, corpo.movimentos)
    }
    invalidarCobertura()
    return Response.json(r)
  } catch (e) {
    return erroJson(e)
  }
}
