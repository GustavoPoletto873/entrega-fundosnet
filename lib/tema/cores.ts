/*
 * Cores: conversões (hex, RGB, HSV, OKLCH), contraste e a paleta nomeada do seletor.
 * Sem dependências: roda no navegador e no servidor.
 */

export type Rgb = { r: number; g: number; b: number }

const limitar = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))

/** "#abc", "#aabbcc" ou "#aabbccdd" (com ou sem #) → RGB 0–255 (+ alfa 0–1). */
export function lerHex(texto: string): (Rgb & { a: number }) | null {
  const h = texto.trim().replace(/^#/, "")
  if (!/^([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(h)) return null
  const cheio = h.length === 3 ? h.replace(/./g, (c) => c + c) : h
  const n = (i: number) => parseInt(cheio.slice(i, i + 2), 16)
  return { r: n(0), g: n(2), b: n(4), a: cheio.length === 8 ? n(6) / 255 : 1 }
}

export function paraHex({ r, g, b }: Rgb): string {
  const p = (v: number) => Math.round(limitar(v, 0, 255)).toString(16).padStart(2, "0")
  return `#${p(r)}${p(g)}${p(b)}`.toUpperCase()
}

/** Normaliza qualquer hex aceito para "#RRGGBB" (ou null). */
export function normalizarHex(texto: string): string | null {
  const c = lerHex(texto)
  return c ? paraHex(c) : null
}

export function rgba(hex: string, alfa = 1): string {
  const c = lerHex(hex) ?? { r: 0, g: 0, b: 0, a: 1 }
  const a = Math.round(limitar(alfa) * 1000) / 1000
  return a >= 1 ? paraHex(c) : `rgba(${c.r}, ${c.g}, ${c.b}, ${a})`
}

/* ── OKLCH → sRGB (com ajuste de gama: reduz o croma até caber) ── */

function oklchParaRgbLinear(L: number, C: number, H: number): [number, number, number] {
  const hr = (H * Math.PI) / 180
  const a = C * Math.cos(hr)
  const b = C * Math.sin(hr)
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b
  const s_ = L - 0.0894841775 * a - 1.291485548 * b
  const l = l_ ** 3
  const m = m_ ** 3
  const s = s_ ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
}

const gama = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))

export function oklchParaHex(L: number, C: number, H: number): string {
  let c = C
  let rgb = oklchParaRgbLinear(L, c, H)
  for (let i = 0; i < 24 && rgb.some((v) => v < -0.0005 || v > 1.0005); i++) {
    c *= 0.9
    rgb = oklchParaRgbLinear(L, c, H)
  }
  const [r, g, b] = rgb.map((v) => gama(limitar(v)) * 255)
  return paraHex({ r, g, b })
}

/** Cor de um token do tema ("oklch(0.2 0.03 262 / 13%)", "#abc", "rgba(...)") → hex + alfa. */
export function corCssParaHex(css: string): { hex: string; alfa: number } {
  const o = css.match(/oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+)%)?\s*\)/i)
  if (o) return { hex: oklchParaHex(+o[1], +o[2], +o[3]), alfa: o[4] !== undefined ? +o[4] / 100 : 1 }
  const r = css.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)/i)
  if (r) return { hex: paraHex({ r: +r[1], g: +r[2], b: +r[3] }), alfa: r[4] !== undefined ? +r[4] : 1 }
  const h = lerHex(css)
  return h ? { hex: paraHex(h), alfa: h.a } : { hex: "#000000", alfa: 1 }
}

/* ── HSV (espectro personalizado) ── */

export type Hsv = { h: number; s: number; v: number }

export function hsvParaHex({ h, s, v }: Hsv): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1))
  }
  return paraHex({ r: f(5) * 255, g: f(3) * 255, b: f(1) * 255 })
}

export function hexParaHsv(hex: string): Hsv {
  const c = lerHex(hex) ?? { r: 0, g: 0, b: 0 }
  const r = c.r / 255
  const g = c.g / 255
  const b = c.b / 255
  const max = Math.max(r, g, b)
  const d = max - Math.min(r, g, b)
  let h = 0
  if (d) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  return { h, s: max ? d / max : 0, v: max }
}

/* ── contraste (WCAG) ── */

export function luminancia(hex: string): number {
  const c = lerHex(hex) ?? { r: 0, g: 0, b: 0 }
  return 0.2126 * linear(c.r / 255) + 0.7152 * linear(c.g / 255) + 0.0722 * linear(c.b / 255)
}

export function contraste(a: string, b: string): number {
  const [x, y] = [luminancia(a), luminancia(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

/** Mistura duas cores em RGB (t = 0 → a, 1 → b). */
export function misturar(a: string, b: string, t: number): string {
  const x = lerHex(a) ?? { r: 0, g: 0, b: 0 }
  const y = lerHex(b) ?? { r: 0, g: 0, b: 0 }
  return paraHex({ r: x.r + (y.r - x.r) * t, g: x.g + (y.g - x.g) * t, b: x.b + (y.b - x.b) * t })
}

/** Texto legível sobre a cor: quase preto ou quase branco. */
export function textoSobre(hex: string): string {
  return contraste(hex, "#0A0A0A") >= contraste(hex, "#FAFAFA") ? "#0A0A0A" : "#FAFAFA"
}

/* ── paleta nomeada ─────────────────────────────────────────────────── */

export const PASSOS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const

// luminosidade e croma por passo (perfil de uma cor saturada); os tons claros (amarelo, lima…) sobem no meio
const L_BASE = [0.971, 0.936, 0.885, 0.808, 0.704, 0.637, 0.577, 0.505, 0.444, 0.396, 0.258]
const C_BASE = [0.013, 0.032, 0.062, 0.114, 0.191, 0.237, 0.245, 0.213, 0.177, 0.141, 0.092]
const C_NEUTRO = [0.003, 0.007, 0.013, 0.02, 0.028, 0.036, 0.04, 0.04, 0.036, 0.032, 0.026]
const CLAREAR = [0, 0, 0.012, 0.04, 0.075, 0.11, 0.09, 0.055, 0.03, 0.018, 0.012]

type DefMatiz = { id: string; nome: string; en: string; h: number; c: number; claro?: number; neutro?: boolean }

const MATIZES: DefMatiz[] = [
  { id: "vermelho", nome: "Vermelho", en: "red", h: 27, c: 1 },
  { id: "laranja", nome: "Laranja", en: "orange", h: 48, c: 0.95, claro: 0.45 },
  { id: "ambar", nome: "Âmbar", en: "amber", h: 72, c: 0.85, claro: 1 },
  { id: "amarelo", nome: "Amarelo", en: "yellow", h: 96, c: 0.8, claro: 1.2 },
  { id: "lima", nome: "Lima", en: "lime", h: 128, c: 0.85, claro: 1 },
  { id: "verde", nome: "Verde", en: "green", h: 149, c: 0.9, claro: 0.65 },
  { id: "esmeralda", nome: "Esmeralda", en: "emerald", h: 163, c: 0.75, claro: 0.55 },
  { id: "petroleo", nome: "Petróleo", en: "teal", h: 183, c: 0.62, claro: 0.55 },
  { id: "ciano", nome: "Ciano", en: "cyan", h: 212, c: 0.62, claro: 0.6 },
  { id: "ceu", nome: "Céu", en: "sky", h: 236, c: 0.68, claro: 0.45 },
  { id: "azul", nome: "Azul", en: "blue", h: 260, c: 0.95 },
  { id: "indigo", nome: "Índigo", en: "indigo", h: 277, c: 0.9, claro: -0.3 },
  { id: "violeta", nome: "Violeta", en: "violet", h: 293, c: 0.95 },
  { id: "roxo", nome: "Roxo", en: "purple", h: 304, c: 1 },
  { id: "fucsia", nome: "Fúcsia", en: "fuchsia", h: 322, c: 1, claro: 0.15 },
  { id: "rosa", nome: "Rosa", en: "pink", h: 354, c: 0.92, claro: 0.15 },
  { id: "rose", nome: "Rosé", en: "rose", h: 13, c: 1 },
  { id: "ardosia", nome: "Ardósia", en: "slate", h: 257, c: 1, neutro: true },
  { id: "cinza", nome: "Cinza", en: "gray", h: 264, c: 0.6, neutro: true },
  { id: "zinco", nome: "Zinco", en: "zinc", h: 286, c: 0.35, neutro: true },
  { id: "neutro", nome: "Neutro", en: "neutral", h: 0, c: 0, neutro: true },
  { id: "pedra", nome: "Pedra", en: "stone", h: 56, c: 0.4, neutro: true },
]

export type Amostra = { hex: string; nome: string; passo: number }
export type LinhaPaleta = { id: string; nome: string; en: string; amostras: Amostra[] }

export const PALETA: LinhaPaleta[] = MATIZES.map((m) => ({
  id: m.id,
  nome: m.nome,
  en: m.en,
  amostras: PASSOS.map((passo, i) => {
    const L = Math.min(0.985, L_BASE[i] + (m.claro ?? 0) * CLAREAR[i])
    const C = (m.neutro ? C_NEUTRO[i] : C_BASE[i]) * m.c
    return { hex: oklchParaHex(L, C, m.h), nome: `${m.nome}-${passo}`, passo }
  }),
}))

const POR_HEX = new Map(PALETA.flatMap((l) => l.amostras.map((a) => [a.hex, a.nome] as const)))

/** Nome da cor na paleta ("Azul-500"), "Branco"/"Preto", ou null se for uma cor livre. */
export function nomeDaCor(hex: string): string | null {
  const h = normalizarHex(hex)
  if (!h) return null
  if (h === "#FFFFFF") return "Branco"
  if (h === "#000000") return "Preto"
  return POR_HEX.get(h) ?? null
}

/** Busca sem acento e em português ou inglês: "azul", "blue", "esmer"… */
export function filtrarPaleta(texto: string): LinhaPaleta[] {
  const sem = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
  const termos = sem(texto).split(/[\s,]+/).filter(Boolean)
  if (!termos.length) return PALETA
  return PALETA.filter((l) => termos.some((t) => sem(l.nome).includes(t) || l.en.includes(t) || l.id.includes(t)))
}
