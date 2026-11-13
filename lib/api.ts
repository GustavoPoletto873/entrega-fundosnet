import "server-only"

/**
 * O servidor roda em 127.0.0.1 e dispara entregas reais. Para que nenhuma outra página aberta no
 * navegador consiga acionar a API (CSRF contra localhost), toda escrita exige JSON e mesma origem.
 */
export function exigirMesmaOrigem(req: Request): Response | null {
  const tipo = req.headers.get("content-type") ?? ""
  if (!tipo.includes("application/json")) return Response.json({ erro: "Content-Type deve ser application/json" }, { status: 415 })
  const origem = req.headers.get("origin")
  const host = req.headers.get("host")
  if (origem && host && new URL(origem).host !== host) return Response.json({ erro: "Origem não permitida" }, { status: 403 })
  return null
}

export function erroJson(e: unknown, status = 500) {
  return Response.json({ erro: e instanceof Error ? e.message : String(e) }, { status })
}
