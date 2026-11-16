import { administradora, carregarConfig } from "@/lib/config"
import { erroJson } from "@/lib/api"
import type { PedidoPlano } from "@/lib/nuvem/comum"
import { noRetrato, origemPermitida, validarRetrato } from "@/lib/nuvem/pedido"
import { planejarFnet, planejarInternoNuvem, planejarPacote } from "@/lib/nuvem/servidor"
import { comCacheDeListagem } from "@/lib/arquivos"

export const maxDuration = 60

/** Plano de uma execução no app publicado (o navegador executa item a item). */
export async function POST(req: Request) {
  const bloqueio = origemPermitida(req)
  if (bloqueio) return bloqueio
  try {
    const p = (await req.json()) as PedidoPlano
    const retrato = validarRetrato(p.retrato)
    const cfg = carregarConfig()
    const adm = administradora(cfg, p.adm)
    if (!adm.canais.includes(p.tipo)) return erroJson(new Error(`${adm.nome} não usa ${p.tipo}`), 400)
    const limite = p.limite && p.limite > 0 ? Math.floor(p.limite) : undefined
    const filtro = p.filtro?.trim() || undefined
    const plano = await noRetrato(retrato, () =>
      comCacheDeListagem(() => {
        if (p.tipo === "fundosnet") return planejarFnet(cfg, adm, p.modo, filtro, limite, p.liberar)
        if (p.tipo === "interno") return planejarInternoNuvem(cfg, adm, filtro, limite)
        if (p.tipo === "pacote") return planejarPacote(cfg, adm, p.liberar)
        throw new Error(`Tipo não disponível no app publicado: ${p.tipo}`)
      })
    )
    return Response.json(plano)
  } catch (e) {
    return erroJson(e, 400)
  }
}
