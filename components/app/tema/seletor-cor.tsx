"use client"

import * as React from "react"
import { ArrowLeftRightIcon, PipetteIcon, SearchIcon, SpaceIcon, Trash2Icon } from "lucide-react"
import { cn } from "@/lib/utils"
import { Input } from "@/components/ui/input"
import { Slider } from "@/components/ui/slider"
import { PASSOS, filtrarPaleta, hexParaHsv, hsvParaHex, nomeDaCor, normalizarHex, rgba, type Hsv } from "@/lib/tema/cores"
import { comTipo, corNaPosicao, ordenadas, type Parada, type Pintura, type TipoPintura } from "@/lib/tema/pintura"
import { coresRecentes, lembrarCor } from "./use-tema"

const ROTULO_TIPO: Record<TipoPintura, string> = { solida: "Sólida", linear: "Linear", radial: "Radial", conica: "Cônico" }
const TODOS: TipoPintura[] = ["solida", "linear", "radial", "conica"]
const limitar = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

type PropsSeletor = {
  valor: Pintura
  onChange: (p: Pintura) => void
  /** abas disponíveis (ex.: só "solida" para a cor de destaque) */
  tipos?: TipoPintura[]
  semAlfa?: boolean
}

/** Seletor de cor: sólida ou gradiente com várias paradas, paleta filtrável, espectro livre e conta-gotas. */
export function SeletorCor({ valor, onChange, tipos = TODOS, semAlfa }: PropsSeletor) {
  const [sel, setSel] = React.useState(0)
  const [filtro, setFiltro] = React.useState("")
  const [espectro, setEspectro] = React.useState(false)
  const [recentes, setRecentes] = React.useState<string[]>(() => (typeof window === "undefined" ? [] : coresRecentes()))
  const i = Math.min(sel, valor.paradas.length - 1)
  const parada = valor.paradas[i]
  const gradiente = valor.tipo !== "solida"

  const mudarParada = (patch: Partial<Parada>) => onChange({ ...valor, paradas: valor.paradas.map((p, k) => (k === i ? { ...p, ...patch } : p)) })
  const escolher = (hex: string, guardar = true) => {
    mudarParada({ cor: hex })
    if (guardar) {
      lembrarCor(hex)
      setRecentes(coresRecentes())
    }
  }

  const conta = typeof window !== "undefined" && "EyeDropper" in window
  async function contaGotas() {
    try {
      const Ctor = (window as unknown as { EyeDropper: new () => { open(): Promise<{ sRGBHex: string }> } }).EyeDropper
      const r = await new Ctor().open()
      const hex = normalizarHex(r.sRGBHex)
      if (hex) escolher(hex)
    } catch {
      /* cancelado (Esc) */
    }
  }

  return (
    <div className="grid grid-cols-1 gap-3">
      {tipos.length > 1 && (
        <div className="grid rounded-lg bg-muted p-0.5" style={{ gridTemplateColumns: `repeat(${tipos.length}, minmax(0, 1fr))` }} role="tablist" aria-label="Tipo de cor">
          {tipos.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={valor.tipo === t}
              onClick={() => {
                onChange(comTipo(valor, t))
                setSel(0)
              }}
              className={cn(
                "rounded-md py-1.5 text-[13px] transition-colors",
                valor.tipo === t ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {ROTULO_TIPO[t]}
            </button>
          ))}
        </div>
      )}

      {gradiente && <ControlesGradiente p={valor} sel={i} onSel={setSel} onChange={onChange} />}

      <div className="flex items-center gap-2">
        <span className="xadrez size-8 shrink-0 overflow-hidden rounded-md ring-1 ring-border" aria-hidden>
          <span className="block size-full" style={{ background: rgba(parada.cor, parada.alfa) }} />
        </span>
        <CampoHex key={`${i}-${parada.cor}`} valor={parada.cor} onCommit={escolher} />
        {!semAlfa && <CampoAlfa key={`${i}-${parada.alfa}`} valor={parada.alfa} onCommit={(alfa) => mudarParada({ alfa })} />}
      </div>

      <div className="flex items-center gap-1.5">
        {["#FFFFFF", "#000000"].map((h) => (
          <button
            key={h}
            type="button"
            title={h === "#FFFFFF" ? "Branco" : "Preto"}
            aria-label={h === "#FFFFFF" ? "Branco" : "Preto"}
            onClick={() => escolher(h)}
            className={cn("size-7 shrink-0 rounded-md ring-1 ring-border transition-transform hover:scale-105", parada.cor === h && "ring-2 ring-foreground")}
            style={{ background: h }}
          />
        ))}
        <div className="relative min-w-0 flex-1">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder="Filtrar: azul, rosa…" className="h-8 pl-8 text-[13px]" aria-label="Filtrar cores da paleta" />
        </div>
        <button
          type="button"
          aria-pressed={espectro}
          title="Cor livre (espectro)"
          aria-label="Cor livre (espectro)"
          onClick={() => setEspectro((v) => !v)}
          className={cn("size-7 shrink-0 rounded-full ring-offset-2 ring-offset-popover transition-transform hover:scale-105", espectro && "ring-2 ring-foreground")}
          style={{ background: "conic-gradient(#f43f5e, #f59e0b, #eab308, #22c55e, #06b6d4, #3b82f6, #8b5cf6, #ec4899, #f43f5e)" }}
        />
        {conta && (
          <button type="button" onClick={contaGotas} title="Conta-gotas: pegar uma cor da tela" aria-label="Conta-gotas" className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground">
            <PipetteIcon className="size-4" />
          </button>
        )}
      </div>

      {espectro && <Espectro hex={parada.cor} onChange={(h) => escolher(h, false)} onFim={(h) => escolher(h)} />}

      <Paleta filtro={filtro} atual={parada.cor} onEscolher={escolher} />

      {recentes.length > 0 && (
        <div className="grid grid-cols-1 gap-1.5">
          <p className="text-[11px] text-muted-foreground">Recentes</p>
          <div className="flex flex-wrap gap-1.5">
            {recentes.map((h) => (
              <button
                key={h}
                type="button"
                title={`${nomeDaCor(h) ?? "Personalizada"} · ${h}`}
                aria-label={`${nomeDaCor(h) ?? "Personalizada"} ${h}`}
                onClick={() => escolher(h)}
                className={cn("size-6 rounded-md ring-1 ring-border transition-transform hover:scale-110", parada.cor === h && "ring-2 ring-foreground")}
                style={{ background: h }}
              />
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center gap-2 border-t border-border pt-2.5">
        <span className="size-4 rounded-full ring-1 ring-border" style={{ background: parada.cor }} aria-hidden />
        <span className="text-sm font-medium">{nomeDaCor(parada.cor) ?? "Personalizada"}</span>
        {gradiente && <span className="text-xs text-muted-foreground">· parada {i + 1} de {valor.paradas.length}</span>}
        <span className="ml-auto font-mono text-xs text-muted-foreground">
          {parada.cor}
          {parada.alfa < 1 && ` · ${Math.round(parada.alfa * 100)}%`}
        </span>
      </div>
    </div>
  )
}

/* ── campos ── */

function CampoHex({ valor, onCommit }: { valor: string; onCommit: (hex: string) => void }) {
  const [texto, setTexto] = React.useState(valor)
  const confirmar = () => {
    const h = normalizarHex(texto)
    if (h && h !== valor) onCommit(h)
    else setTexto(valor)
  }
  return (
    <Input
      value={texto}
      onChange={(e) => {
        setTexto(e.target.value)
        // 6 dígitos completos: já aplica (dá para colar "#3b82f6")
        const h = /^#?[0-9a-f]{6}$/i.test(e.target.value.trim()) ? normalizarHex(e.target.value) : null
        if (h && h !== valor) onCommit(h)
      }}
      onBlur={confirmar}
      onKeyDown={(e) => e.key === "Enter" && confirmar()}
      spellCheck={false}
      aria-label="Cor em hexadecimal"
      className="h-8 min-w-0 flex-1 font-mono text-[13px] uppercase"
    />
  )
}

function CampoAlfa({ valor, onCommit }: { valor: number; onCommit: (alfa: number) => void }) {
  const [texto, setTexto] = React.useState(String(Math.round(valor * 100)))
  const confirmar = () => {
    const n = Number(texto.replace(/\D/g, ""))
    if (texto.trim() !== "" && Number.isFinite(n)) onCommit(limitar(n, 0, 100) / 100)
    else setTexto(String(Math.round(valor * 100)))
  }
  return (
    <div className="relative w-[4.5rem] shrink-0">
      <Input
        value={texto}
        inputMode="numeric"
        onChange={(e) => setTexto(e.target.value.replace(/[^\d]/g, "").slice(0, 3))}
        onBlur={confirmar}
        onKeyDown={(e) => {
          if (e.key === "Enter") confirmar()
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault()
            const n = limitar(Math.round(valor * 100) + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 10 : 1), 0, 100)
            setTexto(String(n))
            onCommit(n / 100)
          }
        }}
        aria-label="Opacidade em %"
        className="h-8 pr-6 text-right font-mono text-[13px]"
      />
      <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs text-muted-foreground">%</span>
    </div>
  )
}

/* ── gradiente: barra com paradas, ângulo, centro ── */

function ControlesGradiente({ p, sel, onSel, onChange }: { p: Pintura; sel: number; onSel: (i: number) => void; onChange: (p: Pintura) => void }) {
  const barra = React.useRef<HTMLDivElement>(null)
  const arrastando = React.useRef<number | null>(null)
  const posDe = (x: number) => {
    const r = barra.current!.getBoundingClientRect()
    return Math.round(limitar(((x - r.left) / r.width) * 100, 0, 100))
  }
  const mover = (k: number, pos: number) => onChange({ ...p, paradas: p.paradas.map((s, j) => (j === k ? { ...s, pos } : s)) })
  const remover = (k: number) => {
    if (p.paradas.length <= 2) return
    onChange({ ...p, paradas: p.paradas.filter((_, j) => j !== k) })
    onSel(Math.max(0, k - 1))
  }
  const faixa = ordenadas(p)
    .map((s) => `${rgba(s.cor, s.alfa)} ${s.pos}%`)
    .join(", ")

  return (
    <div className="grid grid-cols-1 gap-2.5">
      <div className="px-2">
        <div
          ref={barra}
          className="xadrez relative h-7 cursor-copy touch-none rounded-md ring-1 ring-border"
          title="Clique para adicionar uma parada; arraste as bolinhas"
          onPointerDown={(e) => {
            const alvo = (e.target as HTMLElement).closest<HTMLElement>("[data-parada]")
            e.currentTarget.setPointerCapture(e.pointerId)
            if (alvo) {
              const k = Number(alvo.dataset.parada)
              onSel(k)
              arrastando.current = k
              return
            }
            if (p.paradas.length >= 12) return
            const pos = posDe(e.clientX)
            const c = corNaPosicao(p, pos)
            onChange({ ...p, paradas: [...p.paradas, { cor: c.cor, alfa: c.alfa, pos }] })
            onSel(p.paradas.length)
            arrastando.current = p.paradas.length
          }}
          onPointerMove={(e) => arrastando.current !== null && mover(arrastando.current, posDe(e.clientX))}
          onPointerUp={() => (arrastando.current = null)}
          onPointerCancel={() => (arrastando.current = null)}
        >
          <div className="absolute inset-0 rounded-md" style={{ background: `linear-gradient(90deg, ${faixa})` }} />
          {p.paradas.map((s, k) => (
            <button
              key={k}
              type="button"
              data-parada={k}
              role="slider"
              aria-label={`Parada ${k + 1}, ${nomeDaCor(s.cor) ?? s.cor}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={s.pos}
              aria-valuetext={`${s.pos}%`}
              onFocus={() => onSel(k)}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                  e.preventDefault()
                  mover(k, limitar(s.pos + (e.key === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 10 : 1), 0, 100))
                }
                if (e.key === "Delete" || e.key === "Backspace") {
                  e.preventDefault()
                  remover(k)
                }
              }}
              className={cn(
                "absolute top-1/2 grid -translate-x-1/2 -translate-y-1/2 cursor-grab place-items-center rounded-full bg-white shadow-md ring-1 ring-black/30 transition-[width,height] outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing",
                k === sel ? "z-10 size-6" : "size-5"
              )}
              style={{ left: `${s.pos}%` }}
            >
              <span className="xadrez block size-[calc(100%-6px)] overflow-hidden rounded-full">
                <span className="block size-full" style={{ background: rgba(s.cor, s.alfa) }} />
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center gap-1">
        <span className="text-[11px] text-muted-foreground">{p.paradas.length} cores</span>
        <div className="ml-auto flex items-center gap-0.5">
          <BotaoIcone
            titulo="Inverter as cores"
            onClick={() => onChange({ ...p, paradas: p.paradas.map((s) => ({ ...s, pos: 100 - s.pos })) })}
          >
            <ArrowLeftRightIcon />
          </BotaoIcone>
          <BotaoIcone
            titulo="Distribuir por igual"
            onClick={() => {
              const ordem = ordenadas(p)
              onChange({ ...p, paradas: ordem.map((s, j) => ({ ...s, pos: Math.round((j / (ordem.length - 1)) * 100) })) })
            }}
          >
            <SpaceIcon />
          </BotaoIcone>
          <BotaoIcone titulo={p.paradas.length > 2 ? "Remover esta parada (Delete)" : "Um gradiente precisa de pelo menos 2 cores"} disabled={p.paradas.length <= 2} onClick={() => remover(sel)}>
            <Trash2Icon />
          </BotaoIcone>
        </div>
      </div>

      {(p.tipo === "linear" || p.tipo === "conica") && <ControleAngulo angulo={p.angulo} onChange={(angulo) => onChange({ ...p, angulo })} />}

      {(p.tipo === "radial" || p.tipo === "conica") && (
        <div className="flex items-center gap-3">
          <span className="w-14 text-[11px] text-muted-foreground">Centro</span>
          <div className="grid grid-cols-3 gap-0.5 rounded-md bg-muted p-0.5" role="radiogroup" aria-label="Centro do gradiente">
            {[0, 50, 100].flatMap((y) =>
              [0, 50, 100].map((x) => {
                const ativo = p.centro.x === x && p.centro.y === y
                return (
                  <button
                    key={`${x}-${y}`}
                    type="button"
                    role="radio"
                    aria-checked={ativo}
                    aria-label={`Centro ${y === 0 ? "em cima" : y === 50 ? "no meio" : "embaixo"}, ${x === 0 ? "à esquerda" : x === 50 ? "no centro" : "à direita"}`}
                    onClick={() => onChange({ ...p, centro: { x, y } })}
                    className={cn("grid size-5 place-items-center rounded-sm", ativo ? "bg-background" : "hover:bg-background/50")}
                  >
                    <span className={cn("size-1.5 rounded-full", ativo ? "bg-foreground" : "bg-muted-foreground/50")} />
                  </button>
                )
              })
            )}
          </div>
          {p.tipo === "radial" && (
            <div className="ml-auto grid grid-cols-2 rounded-md bg-muted p-0.5 text-[12px]" role="radiogroup" aria-label="Forma">
              {(["circulo", "elipse"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  role="radio"
                  aria-checked={p.forma === f}
                  onClick={() => onChange({ ...p, forma: f })}
                  className={cn("rounded px-2 py-1", p.forma === f ? "bg-background text-foreground" : "text-muted-foreground hover:text-foreground")}
                >
                  {f === "circulo" ? "Círculo" : "Elipse"}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function BotaoIcone({ titulo, onClick, disabled, children }: { titulo: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={titulo}
      aria-label={titulo}
      disabled={disabled}
      onClick={onClick}
      className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-3.5"
    >
      {children}
    </button>
  )
}

/** Ângulo: mostrador para girar, controle deslizante e número. */
function ControleAngulo({ angulo, onChange }: { angulo: number; onChange: (a: number) => void }) {
  const dial = React.useRef<HTMLDivElement>(null)
  const girando = React.useRef(false)
  const deEvento = (e: React.PointerEvent) => {
    const r = dial.current!.getBoundingClientRect()
    const a = (Math.atan2(e.clientX - (r.left + r.width / 2), -(e.clientY - (r.top + r.height / 2))) * 180) / Math.PI
    // Shift: de 15 em 15°
    const g = (Math.round(a) + 360) % 360
    return e.shiftKey ? (Math.round(g / 15) * 15) % 360 : g
  }
  return (
    <div className="flex items-center gap-3">
      <span className="w-14 text-[11px] text-muted-foreground">Ângulo</span>
      <div
        ref={dial}
        className="relative size-7 shrink-0 cursor-grab touch-none rounded-full bg-muted ring-1 ring-border active:cursor-grabbing"
        title="Arraste para girar (Shift: de 15 em 15°)"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          girando.current = true
          onChange(deEvento(e))
        }}
        onPointerMove={(e) => girando.current && onChange(deEvento(e))}
        onPointerUp={() => (girando.current = false)}
        aria-hidden
      >
        <span className="absolute top-1/2 left-1/2 h-[45%] w-0.5 origin-bottom -translate-x-1/2 -translate-y-full rounded-full bg-foreground" style={{ transform: `translate(-50%, -100%) rotate(${angulo}deg)` }} />
      </div>
      <Slider value={[angulo]} min={0} max={359} onValueChange={(v) => onChange(Array.isArray(v) ? v[0] : v)} aria-label="Ângulo do gradiente" className="flex-1" />
      <div className="relative w-16 shrink-0">
        <Input
          key={angulo}
          defaultValue={angulo}
          inputMode="numeric"
          onBlur={(e) => onChange(((Number(e.target.value.replace(/\D/g, "")) % 360) + 360) % 360)}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          aria-label="Ângulo em graus"
          className="h-8 pr-5 text-right font-mono text-[13px]"
        />
        <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-xs text-muted-foreground">°</span>
      </div>
    </div>
  )
}

/* ── espectro livre ── */

function Espectro({ hex, onChange, onFim }: { hex: string; onChange: (hex: string) => void; onFim: (hex: string) => void }) {
  const [hsv, setHsv] = React.useState<Hsv>(() => hexParaHsv(hex))
  // cor mudada por fora (paleta, hex digitado): reposiciona — sem perder o matiz de cinzas enquanto arrasta
  const [visto, setVisto] = React.useState(hex)
  if (hex !== visto) {
    setVisto(hex)
    if (hex !== hsvParaHex(hsv)) setHsv(hexParaHsv(hex))
  }
  const area = React.useRef<HTMLDivElement>(null)
  const faixa = React.useRef<HTMLDivElement>(null)
  const ativo = React.useRef<"area" | "faixa" | null>(null)

  const aplicar = (n: Hsv, fim = false) => {
    setHsv(n)
    const h = hsvParaHex(n)
    setVisto(h)
    if (fim) onFim(h)
    else onChange(h)
  }
  const mover = (e: React.PointerEvent, fim = false) => {
    if (ativo.current === "area") {
      const r = area.current!.getBoundingClientRect()
      aplicar({ ...hsv, s: limitar((e.clientX - r.left) / r.width, 0, 1), v: 1 - limitar((e.clientY - r.top) / r.height, 0, 1) }, fim)
    } else if (ativo.current === "faixa") {
      const r = faixa.current!.getBoundingClientRect()
      aplicar({ ...hsv, h: limitar(((e.clientX - r.left) / r.width) * 360, 0, 359.9) }, fim)
    }
  }
  const eventos = {
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId)
      ativo.current = e.currentTarget.dataset.alvo as "area" | "faixa"
      mover(e)
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => mover(e),
    onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => {
      mover(e, true)
      ativo.current = null
    },
  }
  const teclado = (e: React.KeyboardEvent, qual: "area" | "faixa") => {
    const passo = e.shiftKey ? 0.1 : 0.01
    const n = { ...hsv }
    if (qual === "faixa" && (e.key === "ArrowLeft" || e.key === "ArrowRight")) n.h = limitar(n.h + (e.key === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 15 : 2), 0, 359.9)
    else if (qual === "area" && e.key === "ArrowLeft") n.s = limitar(n.s - passo, 0, 1)
    else if (qual === "area" && e.key === "ArrowRight") n.s = limitar(n.s + passo, 0, 1)
    else if (qual === "area" && e.key === "ArrowUp") n.v = limitar(n.v + passo, 0, 1)
    else if (qual === "area" && e.key === "ArrowDown") n.v = limitar(n.v - passo, 0, 1)
    else return
    e.preventDefault()
    aplicar(n, true)
  }

  return (
    <div className="grid grid-cols-1 gap-2">
      <div
        ref={area}
        tabIndex={0}
        role="slider"
        aria-label="Saturação e brilho"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(hsv.s * 100)}
        aria-valuetext={`saturação ${Math.round(hsv.s * 100)}%, brilho ${Math.round(hsv.v * 100)}%`}
        onKeyDown={(e) => teclado(e, "area")}
        className="relative h-32 cursor-crosshair touch-none rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
        style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${hsv.h} 100% 50%))` }}
        data-alvo="area"
        {...eventos}
      >
        <span
          className="pointer-events-none absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,.4)]"
          style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: hsvParaHex(hsv) }}
        />
      </div>
      <div
        ref={faixa}
        tabIndex={0}
        role="slider"
        aria-label="Matiz"
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={Math.round(hsv.h)}
        onKeyDown={(e) => teclado(e, "faixa")}
        className="relative h-3 cursor-pointer touch-none rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
        style={{ background: "linear-gradient(90deg, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)" }}
        data-alvo="faixa"
        {...eventos}
      >
        <span
          className="pointer-events-none absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,.4)]"
          style={{ left: `${(hsv.h / 360) * 100}%`, background: `hsl(${hsv.h} 100% 50%)` }}
        />
      </div>
    </div>
  )
}

/* ── paleta ── */

function Paleta({ filtro, atual, onEscolher }: { filtro: string; atual: string; onEscolher: (hex: string) => void }) {
  const linhas = React.useMemo(() => filtrarPaleta(filtro), [filtro])
  const grade = React.useRef<HTMLDivElement>(null)
  // foco "itinerante": Tab entra na grade uma vez; as setas andam entre as amostras
  const [escolhido, setFoco] = React.useState<[number, number]>([0, 5])
  // com filtro, a linha guardada pode não existir mais
  const foco: [number, number] = [Math.min(escolhido[0], Math.max(0, linhas.length - 1)), escolhido[1]]
  const colunas = "grid-cols-[4.25rem_repeat(11,minmax(0,1fr))]"

  const andar = (e: React.KeyboardEvent, l: number, c: number) => {
    const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Home: [0, -99], End: [0, 99] }[e.key]
    if (!d) return
    e.preventDefault()
    const n: [number, number] = [limitar(l + d[0], 0, linhas.length - 1), limitar(c + d[1], 0, PASSOS.length - 1)]
    setFoco(n)
    grade.current?.querySelector<HTMLButtonElement>(`[data-pos="${n[0]}-${n[1]}"]`)?.focus()
  }

  return (
    <div className="grid grid-cols-1 gap-1">
      <div className={cn("grid gap-[3px] pr-2 text-center text-[9px] text-muted-foreground tabular-nums", colunas)} aria-hidden>
        <span />
        {PASSOS.map((p) => (
          <span key={p}>{p}</span>
        ))}
      </div>
      <div ref={grade} className="grid max-h-52 grid-cols-1 gap-[3px] overflow-y-auto pr-1" role="grid" aria-label="Paleta de cores">
        {linhas.map((linha, l) => (
          <div key={linha.id} className={cn("grid items-center gap-[3px]", colunas)} role="row">
            <span className="truncate text-[11px] text-muted-foreground" role="rowheader">
              {linha.nome}
            </span>
            {linha.amostras.map((a, c) => {
              const marcada = a.hex === atual
              return (
                <button
                  key={a.hex + c}
                  type="button"
                  role="gridcell"
                  data-pos={`${l}-${c}`}
                  tabIndex={foco[0] === l && foco[1] === c ? 0 : -1}
                  aria-label={`${a.nome} ${a.hex}`}
                  aria-selected={marcada}
                  title={`${a.nome} · ${a.hex}`}
                  onClick={() => {
                    setFoco([l, c])
                    onEscolher(a.hex)
                  }}
                  onKeyDown={(e) => andar(e, l, c)}
                  className={cn(
                    "aspect-square rounded-[3px] outline-none transition-transform hover:z-10 hover:scale-125 focus-visible:z-10 focus-visible:scale-125 focus-visible:ring-2 focus-visible:ring-ring",
                    marcada && "z-10 scale-110 ring-2 ring-foreground"
                  )}
                  style={{ background: a.hex }}
                />
              )
            })}
          </div>
        ))}
        {!linhas.length && <p className="py-4 text-center text-xs text-muted-foreground">Nenhuma cor com “{filtro}”. Tente azul, verde, rosa…</p>}
      </div>
    </div>
  )
}
