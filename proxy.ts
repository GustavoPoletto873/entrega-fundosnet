import { NextResponse, type NextRequest } from "next/server"
import { COOKIE_CHAVE, chaveConfere, chaveConfigurada, cookieConfere, hashDaChave, ipDoPedido, listaDeIps, naVercel, redeLiberada } from "@/lib/rede"

/**
 * App publicado (Vercel): só a rede do escritório (LASTRO_IPS_PERMITIDOS) ou quem tem a chave (LASTRO_CHAVE_ACESSO)
 * entra — página, rotas /api e arquivos. Sem nenhum dos dois configurado, nada abre (falha fechada).
 * No computador (fora da Vercel) não restringe: o servidor já escuta só em 127.0.0.1.
 */
export async function proxy(req: NextRequest) {
  if (!naVercel()) return NextResponse.next()
  if (redeLiberada(req.headers)) return NextResponse.next()
  if (cookieConfere(req.cookies.get(COOKIE_CHAVE)?.value)) return NextResponse.next()

  // formulário de chave (POST, para a chave não ir para URL/histórico/logs): grava o cookie com o hash e recarrega
  if (req.method === "POST" && chaveConfigurada() && (req.headers.get("content-type") ?? "").includes("application/x-www-form-urlencoded")) {
    const informada = String((await req.formData()).get("chave") ?? "")
    if (chaveConfere(informada)) {
      const r = NextResponse.redirect(req.nextUrl, 303)
      r.cookies.set(COOKIE_CHAVE, hashDaChave(informada), { httpOnly: true, secure: true, sameSite: "strict", path: "/", maxAge: 60 * 60 * 12 })
      return r
    }
  }

  const ip = ipDoPedido(req.headers).replace(/[^0-9a-fA-F.:]/g, "") || "desconhecido"
  const semConfig = !listaDeIps().length && !chaveConfigurada()
  const ehApi = req.nextUrl.pathname.startsWith("/api/")
  if (ehApi) return NextResponse.json({ erro: "Acesso restrito à rede do escritório" }, { status: 403 })

  const formChave = chaveConfigurada()
    ? `<form method="post"><input name="chave" type="password" placeholder="Chave de acesso" autocomplete="off" autofocus>
       <button>Entrar</button></form>`
    : ""
  const pagina = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Acesso restrito</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#000;color:#f1efea;font-family:system-ui,sans-serif}
main{max-width:34rem;padding:2rem}h1{font-weight:500;letter-spacing:-.03em}p{color:rgb(241 239 234/.65);line-height:1.5}code{color:#f1efea}
form{display:flex;gap:.5rem;margin-top:1.5rem}input{flex:1;background:#111;border:1px solid #333;color:#f1efea;border-radius:.5rem;padding:.6rem .8rem}
button{background:#f1efea;color:#000;border:0;border-radius:.5rem;padding:.6rem 1rem;font-weight:600;cursor:pointer}</style></head>
<body><main><h1>Acesso restrito à rede do escritório</h1>
<p>${
    semConfig
      ? "O app ainda não tem rede liberada configurada. Cadastre <code>LASTRO_IPS_PERMITIDOS</code> (IP público do escritório) nas variáveis de ambiente da Vercel."
      : `Este app só abre a partir da internet da empresa. Se você está no escritório e caiu aqui, peça para liberar o IP <code>${ip}</code> em <code>LASTRO_IPS_PERMITIDOS</code>.`
  }</p>${formChave}</main></body></html>`
  return new NextResponse(pagina, { status: 403, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } })
}
