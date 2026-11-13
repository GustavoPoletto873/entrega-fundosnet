import "server-only"
import { carregarConfig } from "../config"
import { comRetrato, type Retrato } from "../vfs"

/** Todas as rotas da nuvem só aceitam chamadas da própria página (além da trava de rede do proxy). */
export function origemPermitida(req: Request): Response | null {
  const origem = req.headers.get("origin")
  const host = req.headers.get("host")
  if (origem && host && new URL(origem).host !== host) return Response.json({ erro: "Origem não permitida" }, { status: 403 })
  if (!origem && req.headers.get("sec-fetch-site") === "cross-site") return Response.json({ erro: "Origem não permitida" }, { status: 403 })
  return null
}

export function validarRetrato(r: unknown): Retrato {
  const x = r as Retrato
  if (!x || typeof x !== "object" || typeof x.pastas !== "object" || x.pastas === null) throw new Error("Retrato das pastas ausente — conecte a pasta do trimestre")
  return x
}

/** Roda `fn` enxergando as pastas do retrato enviado pelo navegador. */
export function noRetrato<T>(retrato: Retrato, fn: () => T): T {
  return comRetrato(retrato, carregarConfig().trimestre.pastaBase, fn)
}

/**
 * Arquivo enviado pelo navegador: no próprio formulário ("arquivo") ou, se passava de 4 MB, pelo Vercel Blob
 * ("blob" = pathname privado). O blob é apagado depois de lido.
 */
export async function arquivoDoFormulario(form: FormData): Promise<{ nome: string; bytes: Buffer } | null> {
  const f = form.get("arquivo")
  if (f && typeof f !== "string") return { nome: f.name, bytes: Buffer.from(await f.arrayBuffer()) }
  const blob = form.get("blob")
  if (typeof blob !== "string" || !blob) return null
  if (!/^entrega-cvm\//.test(blob)) throw new Error("Blob inesperado")
  const { get, del } = await import("@vercel/blob")
  const r = await get(blob, { access: "private", useCache: false })
  if (!r || r.statusCode !== 200) throw new Error("Arquivo não encontrado no Vercel Blob")
  const bytes = Buffer.from(await new Response(r.stream).arrayBuffer())
  await del(blob).catch(() => {})
  return { nome: String(form.get("nome") ?? blob.split("/").pop()), bytes }
}
