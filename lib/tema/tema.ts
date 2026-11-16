/*
 * Tema do app: uma base pronta (tokens de cor) + personalizações por cima.
 * Tudo vira variáveis CSS em <html>; o localStorage guarda o tema e as variáveis já calculadas,
 * para um script mínimo no <head> aplicar antes da primeira pintura (sem "piscar" o tema padrão).
 */
import { corCssParaHex, luminancia, misturar, normalizarHex, textoSobre } from "./cores"
import { corMedia, pinturaCamada, pinturaCss, validarPintura, type Pintura } from "./pintura"

export type BaseTema = "preto" | "grafite" | "meia-noite" | "areia" | "floresta" | "claro" | "papel"
export type EstiloAdm = "faixa" | "fundo" | "borda"
export type CorAdm = { pintura: Pintura; estilo: EstiloAdm; intensidade: number }

export type Tema = {
  versao: 1
  base: BaseTema
  /** botões principais, foco, barras de progresso (null = o da base) */
  destaque: string | null
  /** fundo da página */
  fundo: Pintura | null
  /** fundo dos containers (cartões do painel, indicadores, logs) */
  cartoes: Pintura | null
  /** cor das bordas */
  bordas: Pintura | null
  /** arredondamento em rem */
  raio: number
  adms: Record<string, CorAdm>
  landing: {
    escultura: Pintura | null
    /** 0–1: quanto da cor nova entra na escultura */
    intensidade: number
    fundo: string | null
    palavra: Pintura | null
    destaque: string | null
  }
}

export const RAIO_PADRAO = 0.625

export const TEMA_PADRAO: Tema = {
  versao: 1,
  base: "preto",
  destaque: null,
  fundo: null,
  cartoes: null,
  bordas: null,
  raio: RAIO_PADRAO,
  adms: {},
  landing: { escultura: null, intensidade: 0.85, fundo: null, palavra: null, destaque: null },
}

/* ── bases ── */

type Tokens = Record<string, string>
const ok = (L: number, C = 0, H = 0, alfa?: number) => `oklch(${+L.toFixed(3)} ${+C.toFixed(3)} ${H}${alfa !== undefined ? ` / ${alfa}%` : ""})`

const STATUS_ESCURO = { ok: ok(0.78, 0.15, 155), aviso: ok(0.82, 0.14, 80), erro: ok(0.7, 0.19, 25), info: ok(0.78, 0.1, 240), destructive: ok(0.66, 0.2, 25) }
const STATUS_CLARO = { ok: ok(0.53, 0.14, 155), aviso: ok(0.6, 0.15, 65), erro: ok(0.55, 0.21, 25), info: ok(0.52, 0.15, 250), destructive: ok(0.55, 0.21, 25) }

function escura(fundo: number, cartao: number, H = 0, C = 0): Tokens {
  const fg = ok(0.97, C * 0.3, H)
  return {
    background: ok(fundo, C, H),
    foreground: fg,
    card: ok(cartao, C * 1.15, H),
    "card-foreground": fg,
    popover: ok(cartao + 0.025, C * 1.15, H),
    "popover-foreground": fg,
    primary: fg,
    "primary-foreground": ok(fundo, C, H),
    secondary: ok(cartao + 0.065, C * 1.2, H),
    "secondary-foreground": fg,
    muted: ok(cartao + 0.055, C * 1.2, H),
    "muted-foreground": ok(0.69, C * 0.8, H),
    accent: ok(cartao + 0.085, C * 1.3, H),
    "accent-foreground": fg,
    border: C ? ok(0.9, C * 2, H, 13) : ok(1, 0, 0, 11),
    input: C ? ok(0.9, C * 2, H, 18) : ok(1, 0, 0, 16),
    ring: ok(0.62, C, H),
    ...STATUS_ESCURO,
  }
}

function clara(fundo: number, cartao: number, H = 0, C = 0): Tokens {
  const fg = ok(0.18, C * 2, H)
  return {
    background: ok(fundo, C, H),
    foreground: fg,
    card: ok(cartao, C * 0.6, H),
    "card-foreground": fg,
    popover: ok(Math.min(1, cartao + 0.005), C * 0.6, H),
    "popover-foreground": fg,
    primary: fg,
    "primary-foreground": ok(0.985, C, H),
    secondary: ok(fundo - 0.035, C * 1.5, H),
    "secondary-foreground": fg,
    muted: ok(fundo - 0.03, C * 1.5, H),
    "muted-foreground": ok(0.47, C * 2, H),
    accent: ok(fundo - 0.045, C * 1.8, H),
    "accent-foreground": fg,
    border: ok(0.2, C * 2, H, 11),
    input: ok(0.2, C * 2, H, 16),
    ring: ok(0.55, C * 2, H),
    ...STATUS_CLARO,
  }
}

export type DefBase = { id: BaseTema; nome: string; descricao: string; escuro: boolean; tokens: Tokens }

export const BASES: DefBase[] = [
  { id: "preto", nome: "Preto", descricao: "O padrão: preto puro, cinzas neutros", escuro: true, tokens: escura(0, 0.135) },
  { id: "grafite", nome: "Grafite", descricao: "Escuro suave, menos contraste", escuro: true, tokens: escura(0.18, 0.225) },
  { id: "meia-noite", nome: "Meia-noite", descricao: "Azul-marinho profundo", escuro: true, tokens: escura(0.165, 0.215, 262, 0.032) },
  { id: "areia", nome: "Areia", descricao: "Escuro quente, como a escultura", escuro: true, tokens: escura(0.16, 0.205, 70, 0.014) },
  { id: "floresta", nome: "Floresta", descricao: "Verde bem escuro", escuro: true, tokens: escura(0.16, 0.205, 160, 0.024) },
  { id: "claro", nome: "Claro", descricao: "Fundo claro, texto escuro", escuro: false, tokens: clara(0.975, 1) },
  { id: "papel", nome: "Papel", descricao: "Claro e quente, para muita leitura", escuro: false, tokens: clara(0.965, 0.993, 85, 0.008) },
]

export const base = (id: BaseTema) => BASES.find((b) => b.id === id) ?? BASES[0]

/* ── variáveis CSS ── */

/** Tokens que mudam dentro de um container "invertido" (escuro num tema claro, ou claro num escuro). */
const TOKENS_DE_TEXTO = ["background", "foreground", "card-foreground", "muted-foreground", "border", "input", "muted", "accent", "secondary", "secondary-foreground", "ok", "aviso", "erro", "info"]

/**
 * Containers com cor própria: se ficam do lado oposto do tema (ex.: cartões escuros no tema Claro), o texto
 * de dentro passa a usar os tokens de uma base do outro lado — continua legível com qualquer cor escolhida.
 */
export function ladoDosCartoes(t: Tema): "escuro" | "claro" | null {
  if (!t.cartoes) return null
  const b = base(t.base)
  const fundo = corCssParaHex(b.tokens.background).hex
  // transparência: o que se vê é a mistura com o fundo da página
  const alfa = t.cartoes.paradas.reduce((s, p) => s + p.alfa, 0) / t.cartoes.paradas.length
  const l = luminancia(misturar(fundo, corMedia(t.cartoes), alfa))
  if (b.escuro && l > 0.35) return "claro"
  if (!b.escuro && l < 0.2) return "escuro"
  return null
}

export function variaveisDoTema(t: Tema): { vars: Record<string, string>; escuro: boolean; cartao: "escuro" | "claro" | null } {
  const b = base(t.base)
  const vars: Record<string, string> = {}
  for (const [k, v] of Object.entries(b.tokens)) vars[`--${k}`] = v
  const cartao = ladoDosCartoes(t)
  if (cartao) {
    const outra = base(cartao === "escuro" ? "preto" : "claro")
    for (const k of TOKENS_DE_TEXTO) vars[`--c-${k}`] = outra.tokens[k]
  }
  if (t.destaque) {
    vars["--primary"] = t.destaque
    vars["--primary-foreground"] = textoSobre(t.destaque)
    vars["--ring"] = t.destaque
  }
  if (t.bordas) vars["--border"] = pinturaCss({ ...t.bordas, tipo: "solida" })
  vars["--radius"] = `${t.raio}rem`
  vars["--pagina-fundo"] = t.fundo ? pinturaCss(t.fundo) : "var(--background)"
  vars["--cartao-fundo"] = t.cartoes ? pinturaCamada(t.cartoes) : "linear-gradient(var(--card), var(--card))"
  return { vars, escuro: b.escuro, cartao }
}

/* ── validação (tema importado ou salvo por uma versão antiga) ── */

const num = (v: unknown, padrao: number, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : padrao)
const hexOuNull = (v: unknown) => (typeof v === "string" ? normalizarHex(v) : null)

export function validarTema(x: unknown): Tema {
  const t = (x ?? {}) as Partial<Tema>
  const adms: Record<string, CorAdm> = {}
  for (const [id, c] of Object.entries((t.adms ?? {}) as Record<string, CorAdm>)) {
    const pintura = validarPintura(c?.pintura)
    if (pintura && /^[\w-]{1,40}$/.test(id))
      adms[id] = { pintura, estilo: ["faixa", "fundo", "borda"].includes(c.estilo) ? c.estilo : "faixa", intensidade: num(c.intensidade, 0.18, 0.04, 1) }
  }
  const l = (t.landing ?? {}) as Partial<Tema["landing"]>
  return {
    versao: 1,
    base: BASES.some((b) => b.id === t.base) ? (t.base as BaseTema) : "preto",
    destaque: hexOuNull(t.destaque),
    fundo: validarPintura(t.fundo),
    cartoes: validarPintura(t.cartoes),
    bordas: validarPintura(t.bordas),
    raio: num(t.raio, RAIO_PADRAO, 0, 1.5),
    adms,
    landing: {
      escultura: validarPintura(l.escultura),
      intensidade: num(l.intensidade, 0.85, 0, 1),
      fundo: hexOuNull(l.fundo),
      palavra: validarPintura(l.palavra),
      destaque: hexOuNull(l.destaque),
    },
  }
}

/** Chave no localStorage e o script que aplica o tema salvo antes da primeira pintura. */
export const CHAVE_TEMA = "entrega-cvm:tema"

export const SCRIPT_TEMA = `try{var s=JSON.parse(localStorage.getItem(${JSON.stringify(CHAVE_TEMA)})||"null");if(s&&s.vars){var r=document.documentElement;for(var k in s.vars)r.style.setProperty(k,s.vars[k]);r.classList.toggle("dark",!!s.escuro);r.style.colorScheme=s.escuro?"dark":"light";if(s.cartao)r.dataset.cartao=s.cartao}}catch(e){}`
