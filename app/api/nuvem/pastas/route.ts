import { carregarConfig } from "@/lib/config"
import { erroJson } from "@/lib/api"
import { pastasParaVarrer } from "@/lib/nuvem/servidor"
import { nomeBase } from "@/lib/vfs"

/** O que o navegador precisa varrer na pasta do trimestre. */
export async function GET() {
  try {
    const cfg = carregarConfig()
    return Response.json({ raiz: nomeBase(cfg.trimestre.pastaBase), pastas: pastasParaVarrer(cfg) })
  } catch (e) {
    return erroJson(e)
  }
}
