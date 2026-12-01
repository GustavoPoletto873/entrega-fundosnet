import { administradora, carregarConfig } from "@/lib/config"
import { copiarAchados } from "@/lib/cobertura"
import { erroJson, exigirMesmaOrigem } from "@/lib/api"
import { naVercel } from "@/lib/rede"

/**
 * No computador: copia para a pasta certa os relatórios que a conferência Monday × pasta achou em outro lugar.
 * Só o que a própria conferência indicou (nada de caminho vindo do navegador) e nunca sobrescreve.
 * No app publicado quem copia é o navegador (o servidor não enxerga o Drive).
 */
export async function POST(req: Request) {
  const bloqueio = exigirMesmaOrigem(req)
  if (bloqueio) return bloqueio
  try {
    if (naVercel()) return Response.json({ erro: "No app publicado a cópia é feita pelo navegador" }, { status: 400 })
    const { adm, cnpjs } = (await req.json()) as { adm: string; cnpjs?: string[] }
    const cfg = carregarConfig()
    return Response.json(copiarAchados(cfg, administradora(cfg, adm), Array.isArray(cnpjs) ? cnpjs.map(String) : undefined))
  } catch (e) {
    return erroJson(e)
  }
}
