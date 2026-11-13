import { createHash, timingSafeEqual } from "node:crypto"

/**
 * Restrição de acesso do app publicado (Vercel) — mesmo padrão do Bate-carteira:
 *  - LASTRO_IPS_PERMITIDOS: IPs públicos / faixas IPv4 CIDR da rede do escritório (ex.: "203.0.113.10, 198.51.100.0/24")
 *  - LASTRO_CHAVE_ACESSO: chave para quem precisa entrar de fora da rede liberada
 * Diferente do Bate-carteira, aqui a regra FALHA FECHADA: na Vercel, sem IP liberado nem chave, nada abre —
 * este app faz entregas reais (CVM, boards das administradoras).
 * Rodando no computador (fora da Vercel) o servidor já só aceita conexões da própria máquina (127.0.0.1).
 */

export function listaDeIps(texto = process.env.LASTRO_IPS_PERMITIDOS ?? ""): string[] {
  return texto
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

function ipv4ParaNumero(ip: string): number | null {
  const partes = ip.split(".")
  if (partes.length !== 4) return null
  let n = 0
  for (const p of partes) {
    if (!/^\d{1,3}$/.test(p) || +p > 255) return null
    n = n * 256 + +p
  }
  return n
}

function normalizarIp(ip: string): string {
  let s = ip.trim().toLowerCase().replace(/^\[|\]$/g, "")
  if (s.startsWith("::ffff:") && s.includes(".")) s = s.slice(7) // IPv4 escrito como IPv6
  return s
}

/** O IP está na lista (IP exato ou faixa IPv4 em CIDR)? */
export function ipNaLista(ip: string, lista: string[]): boolean {
  const alvo = normalizarIp(ip)
  if (!alvo) return false
  const numero = ipv4ParaNumero(alvo)
  return lista.some((item) => {
    const [base, bits] = item.split("/")
    if (bits === undefined) return normalizarIp(base) === alvo
    const b = ipv4ParaNumero(base.trim())
    const tamanho = Number(bits)
    if (b === null || numero === null || !Number.isInteger(tamanho) || tamanho < 0 || tamanho > 32) return false
    const mascara = tamanho === 0 ? 0 : (0xffffffff << (32 - tamanho)) >>> 0
    return ((b & mascara) >>> 0) === ((numero & mascara) >>> 0)
  })
}

/** IP de quem fez o pedido, como a Vercel informa (o visitante não consegue falsificar esses cabeçalhos lá). */
export function ipDoPedido(cabecalhos: Headers): string {
  return (cabecalhos.get("x-real-ip") ?? cabecalhos.get("x-forwarded-for")?.split(",")[0] ?? "").trim()
}

export function naVercel() {
  return !!process.env.VERCEL
}

export function redeLiberada(cabecalhos: Headers): boolean {
  const lista = listaDeIps()
  return lista.length > 0 && ipNaLista(ipDoPedido(cabecalhos), lista)
}

export const COOKIE_CHAVE = "entrega_chave"

export function chaveConfigurada() {
  return !!process.env.LASTRO_CHAVE_ACESSO
}

/** O cookie guarda só um hash da chave, nunca a chave em si. */
export function hashDaChave(chave: string) {
  return createHash("sha256").update(`entrega-cvm:${chave}`).digest("hex")
}

export function chaveConfere(chave: string | undefined | null) {
  const certa = process.env.LASTRO_CHAVE_ACESSO
  if (!certa || !chave) return false
  const a = Buffer.from(hashDaChave(chave))
  const b = Buffer.from(hashDaChave(certa))
  return a.length === b.length && timingSafeEqual(a, b)
}

export function cookieConfere(valor: string | undefined | null) {
  const certa = process.env.LASTRO_CHAVE_ACESSO
  if (!certa || !valor) return false
  const a = Buffer.from(valor)
  const b = Buffer.from(hashDaChave(certa))
  return a.length === b.length && timingSafeEqual(a, b)
}
