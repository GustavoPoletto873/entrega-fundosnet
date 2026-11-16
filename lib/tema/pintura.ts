/*
 * "Pintura": cor sólida ou gradiente (linear, radial, cônico) com duas ou mais paradas.
 * É o valor que o seletor edita e que vira CSS (containers, fundo, administradoras) ou textura (escultura).
 */
import { hexParaHsv, hsvParaHex, lerHex, misturar, normalizarHex, paraHex, rgba } from "./cores"

export type TipoPintura = "solida" | "linear" | "radial" | "conica"

export type Parada = { cor: string; alfa: number; pos: number }

export type Pintura = {
  tipo: TipoPintura
  /** a sólida usa só a primeira */
  paradas: Parada[]
  /** graus: direção do linear; início do cônico */
  angulo: number
  /** % do centro (radial e cônico) */
  centro: { x: number; y: number }
  forma: "circulo" | "elipse"
}

export function solida(cor: string, alfa = 1): Pintura {
  return { tipo: "solida", paradas: [{ cor, alfa, pos: 0 }], angulo: 135, centro: { x: 50, y: 50 }, forma: "circulo" }
}

export function gradiente(cores: string[], tipo: Exclude<TipoPintura, "solida"> = "linear", angulo = 135): Pintura {
  return {
    tipo,
    paradas: cores.map((cor, i) => ({ cor, alfa: 1, pos: cores.length > 1 ? Math.round((i / (cores.length - 1)) * 100) : 0 })),
    angulo,
    centro: { x: 50, y: 50 },
    forma: "circulo",
  }
}

export const ordenadas = (p: Pintura) => [...p.paradas].sort((a, b) => a.pos - b.pos)

/** Troca o tipo mantendo as cores (sólida → gradiente ganha uma segunda parada em tom vizinho). */
export function comTipo(p: Pintura, tipo: TipoPintura): Pintura {
  if (tipo === p.tipo) return p
  if (tipo === "solida") return { ...p, tipo, paradas: [{ ...ordenadas(p)[0], pos: 0 }] }
  if (p.paradas.length >= 2) return { ...p, tipo }
  const a = p.paradas[0] ?? { cor: "#3B82F6", alfa: 1, pos: 0 }
  return { ...p, tipo, paradas: [{ ...a, pos: 0 }, { cor: tomVizinho(a.cor), alfa: a.alfa, pos: 100 }] }
}

/** Segunda cor de um gradiente novo: o matiz girado 40° com o mesmo brilho (cinzas: um pouco mais claros/escuros). */
function tomVizinho(cor: string) {
  const hsv = hexParaHsv(cor)
  if (hsv.s < 0.15) return misturar(cor, hsv.v < 0.5 ? "#FFFFFF" : "#000000", 0.14)
  return hsvParaHex({ ...hsv, h: (hsv.h + 40) % 360 })
}

/** Cor no ponto `pos` (0–100) do gradiente, interpolada entre as paradas. */
export function corNaPosicao(p: Pintura, pos: number): { cor: string; alfa: number } {
  const ps = ordenadas(p)
  if (pos <= ps[0].pos) return ps[0]
  for (let i = 1; i < ps.length; i++) {
    if (pos <= ps[i].pos) {
      const t = (pos - ps[i - 1].pos) / Math.max(0.0001, ps[i].pos - ps[i - 1].pos)
      return { cor: misturar(ps[i - 1].cor, ps[i].cor, t), alfa: ps[i - 1].alfa + (ps[i].alfa - ps[i - 1].alfa) * t }
    }
  }
  return ps[ps.length - 1]
}

const listaParadas = (p: Pintura, alfa: number) => ordenadas(p).map((s) => `${rgba(s.cor, s.alfa * alfa)} ${Math.round(s.pos * 10) / 10}%`).join(", ")

/** CSS de cor (sólida) ou de imagem (gradientes). `alfa` multiplica a opacidade de todas as paradas. */
export function pinturaCss(p: Pintura, alfa = 1): string {
  const ps = ordenadas(p)
  if (p.tipo === "solida" || ps.length < 2) return rgba(ps[0]?.cor ?? "#000000", (ps[0]?.alfa ?? 1) * alfa)
  const c = `${p.centro.x}% ${p.centro.y}%`
  if (p.tipo === "linear") return `linear-gradient(${p.angulo}deg, ${listaParadas(p, alfa)})`
  if (p.tipo === "radial") return `radial-gradient(${p.forma === "elipse" ? "ellipse" : "circle"} at ${c}, ${listaParadas(p, alfa)})`
  return `conic-gradient(from ${p.angulo}deg at ${c}, ${listaParadas(p, alfa)})`
}

/** Sempre como imagem (para empilhar camadas em `background`): a sólida vira um gradiente de uma cor só. */
export function pinturaCamada(p: Pintura, alfa = 1): string {
  const css = pinturaCss(p, alfa)
  return p.tipo === "solida" || p.paradas.length < 2 ? `linear-gradient(${css}, ${css})` : css
}

/** Cor média (ponderada pela faixa de cada parada) — para conferir contraste com o texto. */
export function corMedia(p: Pintura): string {
  const ps = ordenadas(p)
  if (ps.length < 2 || p.tipo === "solida") return ps[0]?.cor ?? "#000000"
  let r = 0
  let g = 0
  let b = 0
  for (let i = 0; i <= 20; i++) {
    const c = lerHex(corNaPosicao(p, i * 5).cor)!
    r += c.r
    g += c.g
    b += c.b
  }
  return paraHex({ r: r / 21, g: g / 21, b: b / 21 })
}

/** Resumo para a interface: "Azul sólido 80%", "Linear · 3 cores · 135°"… */
export function descreverPintura(p: Pintura): string {
  if (p.tipo === "solida") {
    const s = p.paradas[0]
    return `${s.cor}${s.alfa < 1 ? ` · ${Math.round(s.alfa * 100)}%` : ""}`
  }
  const nome = { linear: "Linear", radial: "Radial", conica: "Cônico" }[p.tipo]
  return `${nome} · ${p.paradas.length} cores${p.tipo !== "radial" ? ` · ${p.angulo}°` : ""}`
}

/** Valida uma pintura vinda de fora (tema importado, localStorage). */
export function validarPintura(x: unknown): Pintura | null {
  const p = x as Pintura
  if (!p || typeof p !== "object" || !Array.isArray(p.paradas) || !p.paradas.length) return null
  if (!["solida", "linear", "radial", "conica"].includes(p.tipo)) return null
  const paradas = p.paradas
    .map((s) => ({ cor: normalizarHex(String(s?.cor ?? "")) ?? "", alfa: Math.min(1, Math.max(0, Number(s?.alfa ?? 1))), pos: Math.min(100, Math.max(0, Number(s?.pos ?? 0))) }))
    .filter((s) => s.cor)
    .slice(0, 12)
  if (!paradas.length) return null
  return {
    tipo: paradas.length < 2 ? "solida" : p.tipo,
    paradas,
    angulo: ((Number(p.angulo) % 360) + 360) % 360 || 0,
    centro: { x: Math.min(100, Math.max(0, Number(p.centro?.x ?? 50))), y: Math.min(100, Math.max(0, Number(p.centro?.y ?? 50))) },
    forma: p.forma === "elipse" ? "elipse" : "circulo",
  }
}

/** Desenha a pintura num canvas 2D (mesma geometria do CSS) — vira a textura que tinge a escultura. */
export function desenharPintura(ctx: CanvasRenderingContext2D, p: Pintura, w: number, h: number) {
  ctx.clearRect(0, 0, w, h)
  const ps = ordenadas(p)
  if (p.tipo === "solida" || ps.length < 2) {
    ctx.fillStyle = rgba(ps[0].cor, ps[0].alfa)
    ctx.fillRect(0, 0, w, h)
    return
  }
  const cx = (p.centro.x / 100) * w
  const cy = (p.centro.y / 100) * h
  let g: CanvasGradient
  if (p.tipo === "linear") {
    // igual ao CSS: 0° = para cima, sentido horário; a linha cobre os cantos
    const a = (p.angulo * Math.PI) / 180
    const dx = Math.sin(a)
    const dy = -Math.cos(a)
    const meio = (Math.abs(w * dx) + Math.abs(h * dy)) / 2
    g = ctx.createLinearGradient(w / 2 - dx * meio, h / 2 - dy * meio, w / 2 + dx * meio, h / 2 + dy * meio)
  } else if (p.tipo === "radial") {
    const raio = Math.max(...[[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => Math.hypot(x - cx, y - cy)))
    g = ctx.createRadialGradient(cx, cy, 0, cx, cy, raio)
  } else {
    g = ctx.createConicGradient(((p.angulo - 90) * Math.PI) / 180, cx, cy)
  }
  for (const s of ps) g.addColorStop(Math.min(1, Math.max(0, s.pos / 100)), rgba(s.cor, s.alfa))
  ctx.fillStyle = g
  ctx.fillRect(0, 0, w, h)
}
