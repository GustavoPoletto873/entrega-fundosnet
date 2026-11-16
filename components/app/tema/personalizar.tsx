"use client"

import * as React from "react"
import { toast } from "sonner"
import { CheckIcon, ClipboardPasteIcon, CopyIcon, PaletteIcon, RotateCcwIcon, ShuffleIcon, Undo2Icon, XIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { Slider } from "@/components/ui/slider"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { PALETA, contraste, corCssParaHex } from "@/lib/tema/cores"
import Link from "next/link"
import { corMedia, gradiente, pinturaCss, solida } from "@/lib/tema/pintura"
import { BASES, RAIO_PADRAO, TEMA_PADRAO, base, ladoDosCartoes, validarTema, type CorAdm, type EstiloAdm, type Tema } from "@/lib/tema/tema"
import { AmostraPintura, CampoPintura } from "./campo-pintura"
import { definirTema, desfazerTema, lerTema, podeDesfazer, useTema } from "./use-tema"

type Aba = "aparencia" | "administradoras" | "inicio"

const hex = (id: string, passo = 500) => PALETA.find((l) => l.id === id)!.amostras.find((a) => a.passo === passo)!.hex
const mudar = (f: (t: Tema) => Tema) => definirTema(f)

/** Botão que abre o painel de personalização (no topo do app ou flutuando na página inicial). */
export function BotaoPersonalizar({ variante = "topo", abaInicial = "aparencia" }: { variante?: "topo" | "flutuante"; abaInicial?: Aba }) {
  const [aberto, setAberto] = React.useState(false)
  return (
    <Sheet open={aberto} onOpenChange={setAberto}>
      <SheetTrigger
        render={
          variante === "topo" ? (
            <Button variant="ghost" size="sm" className="gap-1.5 text-muted-foreground hover:text-foreground" />
          ) : (
            <button
              type="button"
              className="fixed bottom-5 left-5 z-40 flex items-center gap-2 rounded-full border border-white/15 bg-black/60 px-4 py-2.5 text-[13px] text-white backdrop-blur-md transition-colors hover:bg-black/80"
            />
          )
        }
      >
        <PaletteIcon className="size-4" aria-hidden />
        {/* em tela estreita só o ícone aparece, mas o nome continua para leitores de tela */}
        <span className={cn(variante === "topo" && "sr-only md:not-sr-only")}>Personalizar</span>
      </SheetTrigger>
      {aberto && <Painel abaInicial={abaInicial} />}
    </Sheet>
  )
}

function Painel({ abaInicial }: { abaInicial: Aba }) {
  const tema = useTema()
  const [, forcar] = React.useReducer((x: number) => x + 1, 0)

  // Ctrl+Z desfaz (fora de campos de texto, que têm o próprio desfazer)
  React.useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      const alvo = e.target as HTMLElement
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey && !/INPUT|TEXTAREA/.test(alvo.tagName)) {
        e.preventDefault()
        if (desfazerTema()) forcar()
      }
    }
    window.addEventListener("keydown", tecla)
    return () => window.removeEventListener("keydown", tecla)
  }, [])

  async function copiar() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(lerTema(), null, 2))
      toast.success("Tema copiado", { description: "Em outro navegador: Personalizar → Colar tema." })
    } catch {
      toast.error("O navegador não deixou copiar")
    }
  }
  async function colar() {
    let texto = ""
    try {
      texto = await navigator.clipboard.readText()
    } catch {
      texto = window.prompt("Cole aqui o tema copiado:") ?? ""
    }
    if (!texto.trim()) return
    try {
      definirTema(validarTema(JSON.parse(texto)))
      toast.success("Tema aplicado")
    } catch {
      toast.error("Isso não parece um tema copiado do app")
    }
  }
  function restaurar() {
    definirTema(TEMA_PADRAO)
    toast("Tema padrão restaurado", { action: { label: "Desfazer", onClick: () => desfazerTema() } })
  }

  return (
    <SheetContent side="right" overlayClassName="bg-transparent backdrop-blur-none supports-backdrop-filter:backdrop-blur-none" className="w-full gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-md">
      <SheetHeader className="border-b border-border pb-3">
        <SheetTitle className="flex items-center gap-2">
          <PaletteIcon className="size-4" aria-hidden /> Personalizar
        </SheetTitle>
        <SheetDescription className="text-xs">As mudanças aparecem na hora e ficam salvas neste navegador.</SheetDescription>
      </SheetHeader>

      <Tabs defaultValue={abaInicial} className="min-h-0 flex-1 gap-0">
        <div className="border-b border-border px-4 py-2.5">
          <TabsList className="w-full">
            <TabsTrigger value="aparencia">Aparência</TabsTrigger>
            <TabsTrigger value="administradoras">Administradoras</TabsTrigger>
            <TabsTrigger value="inicio">Página inicial</TabsTrigger>
          </TabsList>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <TabsContent value="aparencia" className="grid grid-cols-1 gap-6 p-4">
            <Aparencia tema={tema} />
          </TabsContent>
          <TabsContent value="administradoras" className="grid grid-cols-1 gap-4 p-4">
            <Administradoras tema={tema} />
          </TabsContent>
          <TabsContent value="inicio" className="grid grid-cols-1 gap-5 p-4">
            <PaginaInicial tema={tema} />
          </TabsContent>
        </div>
      </Tabs>

      <div className="flex flex-wrap items-center gap-1.5 border-t border-border p-3">
        <Button variant="outline" size="sm" onClick={() => desfazerTema() && forcar()} disabled={!podeDesfazer()} title="Desfazer (Ctrl+Z)">
          <Undo2Icon /> Desfazer
        </Button>
        <div className="ml-auto flex gap-1">
          <Button variant="ghost" size="sm" onClick={copiar} title="Copiar o tema para usar em outro navegador">
            <CopyIcon /> Copiar
          </Button>
          <Button variant="ghost" size="sm" onClick={colar} title="Aplicar um tema copiado">
            <ClipboardPasteIcon /> Colar
          </Button>
          <Button variant="ghost" size="sm" onClick={restaurar} title="Voltar tudo ao padrão (dá para desfazer)">
            <RotateCcwIcon /> Padrão
          </Button>
        </div>
      </div>
    </SheetContent>
  )
}

function Secao({ titulo, ajuda, children, acao }: { titulo: string; ajuda?: string; children: React.ReactNode; acao?: React.ReactNode }) {
  return (
    <section className="grid grid-cols-1 gap-2.5">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-[11px] font-medium tracking-[0.12em] text-muted-foreground uppercase">{titulo}</h3>
          {ajuda && <p className="mt-0.5 text-xs text-muted-foreground/80">{ajuda}</p>}
        </div>
        {acao}
      </div>
      {children}
    </section>
  )
}

/* ── aparência ── */

const COMBINACOES: { nome: string; aplicar: () => Partial<Tema> }[] = [
  { nome: "Aurora", aplicar: () => ({ base: "meia-noite", destaque: hex("violeta", 400), cartoes: gradiente(["#1B1F3B", "#241B3D"], "linear", 135), fundo: null }) },
  { nome: "Duna", aplicar: () => ({ base: "areia", destaque: hex("ambar", 300), cartoes: null, fundo: gradiente(["#1A140C", "#0B0906"], "radial") }) },
  { nome: "Menta", aplicar: () => ({ base: "floresta", destaque: hex("esmeralda", 400), cartoes: null, fundo: null }) },
  { nome: "Coral", aplicar: () => ({ base: "claro", destaque: hex("rose", 500), cartoes: null, fundo: null }) },
  { nome: "Oceano", aplicar: () => ({ base: "meia-noite", destaque: hex("ciano", 400), cartoes: gradiente(["#0E1A2B", "#0B2230"], "linear", 160), fundo: gradiente(["#06101C", "#020409"], "linear", 180) }) },
]

const DESTAQUES = ["azul", "violeta", "rosa", "rose", "laranja", "ambar", "lima", "esmeralda", "ciano"]

function Aparencia({ tema }: { tema: Tema }) {
  const b = base(tema.base)
  const card = corCssParaHex(b.tokens.card).hex
  const texto = corCssParaHex(b.tokens.foreground).hex
  const fundo = corCssParaHex(b.tokens.background).hex
  const borda = corCssParaHex(b.tokens.border)
  // texto do app sobre os containers (já com o ajuste automático para cores do lado oposto): avisa se ficar difícil de ler
  const lado = ladoDosCartoes(tema)
  const textoCartao = lado ? corCssParaHex(base(lado === "escuro" ? "preto" : "claro").tokens.foreground).hex : texto
  const contrasteCartao = tema.cartoes ? contraste(corMedia(tema.cartoes), textoCartao) : 99
  const minAlfa = tema.cartoes ? Math.min(...tema.cartoes.paradas.map((p) => p.alfa)) : 1
  const avisoCartao =
    contrasteCartao < 4.5 && minAlfa > 0.5
      ? `Contraste baixo com o texto (${contrasteCartao.toFixed(1).replace(".", ",")}:1). Uma cor mais escura ou mais clara deixa a leitura confortável.`
      : null
  const contrasteFundo = tema.fundo ? contraste(corMedia(tema.fundo), texto) : 99
  const avisoFundo = contrasteFundo < 4.5 ? `Contraste baixo com o texto (${contrasteFundo.toFixed(1).replace(".", ",")}:1).` : null

  return (
    <>
      <Secao titulo="Combinações prontas" ajuda="Um ponto de partida; depois ajuste o que quiser.">
        <div className="flex flex-wrap gap-1.5">
          {COMBINACOES.map((c) => (
            <button
              key={c.nome}
              type="button"
              onClick={() => mudar((t) => ({ ...t, ...c.aplicar() }))}
              className="rounded-full border border-border px-3 py-1 text-xs transition-colors hover:bg-accent"
            >
              {c.nome}
            </button>
          ))}
        </div>
      </Secao>

      <Secao titulo="Tema">
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Tema base">
          {BASES.map((x) => {
            const ativo = tema.base === x.id
            return (
              <button
                key={x.id}
                type="button"
                role="radio"
                aria-checked={ativo}
                onClick={() => {
                  const trocaLado = b.escuro !== x.escuro && (tema.cartoes || tema.fundo)
                  mudar((t) => ({ ...t, base: x.id }))
                  if (trocaLado)
                    toast("Suas cores de fundo e containers foram mantidas", {
                      description: "O texto dos containers se ajusta para ficar legível.",
                      action: { label: "Usar as do tema", onClick: () => mudar((t) => ({ ...t, cartoes: null, fundo: null })) },
                    })
                }}
                className={cn(
                  "grid min-w-0 grid-cols-1 content-start gap-1.5 rounded-lg border p-1.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  ativo ? "border-foreground/60 bg-accent/50" : "border-border hover:bg-accent/40"
                )}
              >
                <span className="relative block h-14 rounded-md p-1.5" style={{ background: x.tokens.background }}>
                  <span className="grid h-full content-start gap-1 rounded-[5px] p-1.5" style={{ background: x.tokens.card }}>
                    <span className="h-1.5 w-2/3 rounded-full" style={{ background: x.tokens.foreground }} />
                    <span className="h-1.5 w-1/3 rounded-full" style={{ background: x.tokens["muted-foreground"] }} />
                    <span className="mt-auto ml-auto h-2.5 w-7 rounded-full" style={{ background: tema.destaque ?? x.tokens.primary }} />
                  </span>
                  {ativo && (
                    <span className="absolute top-1 right-1 grid size-4 place-items-center rounded-full bg-foreground text-background">
                      <CheckIcon className="size-3" aria-hidden />
                    </span>
                  )}
                </span>
                <span className="min-w-0 px-0.5">
                  <span className="block text-[13px] font-medium">{x.nome}</span>
                  <span className="line-clamp-2 block text-[11px] leading-snug text-muted-foreground">{x.descricao}</span>
                </span>
              </button>
            )
          })}
        </div>
      </Secao>

      <Secao titulo="Cor de destaque" ajuda="Botões principais, foco e barras de progresso.">
        <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Cor de destaque">
          <button
            type="button"
            role="radio"
            aria-checked={!tema.destaque}
            title="Padrão do tema"
            onClick={() => mudar((t) => ({ ...t, destaque: null }))}
            className={cn("grid size-7 place-items-center rounded-full border border-border text-muted-foreground", !tema.destaque && "ring-2 ring-foreground ring-offset-2 ring-offset-popover")}
          >
            <XIcon className="size-3.5" aria-hidden />
            <span className="sr-only">Padrão</span>
          </button>
          {DESTAQUES.map((id) => {
            const h = hex(id, b.escuro ? 400 : 600)
            const ativo = tema.destaque === h
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={ativo}
                title={PALETA.find((l) => l.id === id)!.nome}
                onClick={() => mudar((t) => ({ ...t, destaque: h }))}
                className={cn("size-7 rounded-full transition-transform hover:scale-110", ativo && "ring-2 ring-foreground ring-offset-2 ring-offset-popover")}
                style={{ background: h }}
              />
            )
          })}
        </div>
        <CampoPintura
          rotulo="Outra cor"
          padraoTexto="Escolha qualquer cor"
          valor={tema.destaque ? solida(tema.destaque) : null}
          padrao={solida(corCssParaHex(b.tokens.primary).hex)}
          tipos={["solida"]}
          semAlfa
          onChange={(p) => mudar((t) => ({ ...t, destaque: p ? p.paradas[0].cor : null }))}
        />
      </Secao>

      <Secao titulo="Superfícies" ajuda="Cor sólida ou gradiente com quantas cores quiser.">
        <CampoPintura rotulo="Fundo da página" valor={tema.fundo} padrao={solida(fundo)} aviso={avisoFundo} onChange={(p) => mudar((t) => ({ ...t, fundo: p }))} />
        <CampoPintura
          rotulo="Containers"
          padraoTexto="Cartões do painel, indicadores, log"
          valor={tema.cartoes}
          padrao={solida(card)}
          aviso={avisoCartao}
          onChange={(p) => mudar((t) => ({ ...t, cartoes: p }))}
        />
        <CampoPintura
          rotulo="Bordas"
          valor={tema.bordas}
          padrao={solida(borda.hex, borda.alfa)}
          tipos={["solida"]}
          onChange={(p) => mudar((t) => ({ ...t, bordas: p }))}
        />
      </Secao>

      <Secao
        titulo="Arredondamento"
        acao={
          tema.raio !== RAIO_PADRAO && (
            <button type="button" className="text-[11px] text-muted-foreground hover:text-foreground" onClick={() => mudar((t) => ({ ...t, raio: RAIO_PADRAO }))}>
              padrão
            </button>
          )
        }
      >
        <div className="flex items-center gap-3">
          <span className="size-8 shrink-0 border-2 border-foreground/70" style={{ borderRadius: `${tema.raio * 1.4}rem` }} aria-hidden />
          <Slider
            value={[tema.raio]}
            min={0}
            max={1.5}
            step={0.0625}
            onValueChange={(v) => mudar((t) => ({ ...t, raio: Array.isArray(v) ? v[0] : v }))}
            aria-label="Arredondamento dos cantos"
          />
          <span className="w-16 text-right text-xs text-muted-foreground">{tema.raio === 0 ? "Reto" : tema.raio < 0.5 ? "Suave" : tema.raio < 1 ? "Médio" : "Redondo"}</span>
        </div>
      </Secao>
    </>
  )
}

/* ── administradoras ── */

const ESTILOS: { id: EstiloAdm; rotulo: string; ajuda: string }[] = [
  { id: "faixa", rotulo: "Faixa", ajuda: "Uma faixa colorida na lateral do cartão" },
  { id: "fundo", rotulo: "Fundo", ajuda: "O cartão inteiro levemente tingido" },
  { id: "borda", rotulo: "Borda", ajuda: "A borda do cartão na cor" },
]

const AUTOMATICAS = ["azul", "esmeralda", "ambar", "rosa", "violeta", "ciano", "laranja", "lima", "fucsia", "ceu", "rose", "indigo"]

function Administradoras({ tema }: { tema: Tema }) {
  const [adms, setAdms] = React.useState<{ id: string; nome: string }[] | null>(null)
  const [erro, setErro] = React.useState<string | null>(null)
  React.useEffect(() => {
    let vivo = true
    fetch("/api/administradoras", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((l) => vivo && setAdms(l), (e) => vivo && setErro(String(e.message ?? e)))
    return () => {
      vivo = false
    }
  }, [])

  const colorirTodas = (comGradiente: boolean) =>
    mudar((t) => {
      const lista = adms ?? []
      const novas: Record<string, CorAdm> = { ...t.adms }
      lista.forEach((a, i) => {
        const id = AUTOMATICAS[i % AUTOMATICAS.length]
        const vizinho = AUTOMATICAS[(i + 1) % AUTOMATICAS.length]
        const pintura = comGradiente ? gradiente([hex(id, 400), hex(vizinho, 500)], "linear", 135) : solida(hex(id, 500))
        novas[a.id] = { pintura, estilo: t.adms[a.id]?.estilo ?? "faixa", intensidade: t.adms[a.id]?.intensidade ?? 0.18 }
      })
      return { ...t, adms: novas }
    })

  const definir = (id: string, c: CorAdm | null) =>
    mudar((t) => {
      const adms = { ...t.adms }
      if (c) adms[id] = c
      else delete adms[id]
      return { ...t, adms }
    })

  if (erro) return <p className="text-sm text-erro">Não foi possível carregar as administradoras: {erro}</p>
  if (!adms) return <div className="h-64 animate-pulse rounded-lg bg-muted" />

  return (
    <>
      <p className="text-xs text-muted-foreground">A cor identifica a administradora no painel e no histórico de execuções.</p>
      <div className="flex flex-wrap gap-1.5">
        <Button variant="outline" size="sm" onClick={() => colorirTodas(false)}>
          <ShuffleIcon /> Colorir todas
        </Button>
        <Button variant="outline" size="sm" onClick={() => colorirTodas(true)}>
          <ShuffleIcon /> Com gradiente
        </Button>
        {Object.keys(tema.adms).length > 0 && (
          <Button variant="ghost" size="sm" onClick={() => mudar((t) => ({ ...t, adms: {} }))}>
            Tirar todas
          </Button>
        )}
      </div>
      <ul className="grid grid-cols-1 gap-3">
        {adms.map((a) => {
          const c = tema.adms[a.id]
          return (
            <li key={a.id} className="grid grid-cols-1 gap-2.5 rounded-lg border border-border p-2.5">
              <div className="flex items-center gap-2.5">
                <PreviaAdm cor={c} />
                <CampoPintura
                  className="min-w-0 flex-1"
                  rotulo={a.nome}
                  padraoTexto="Sem cor"
                  valor={c?.pintura ?? null}
                  padrao={solida(hex(AUTOMATICAS[adms.indexOf(a) % AUTOMATICAS.length]))}
                  onChange={(p) => definir(a.id, p ? { pintura: p, estilo: c?.estilo ?? "faixa", intensidade: c?.intensidade ?? 0.18 } : null)}
                />
              </div>
              {c && (
                <div className="flex flex-wrap items-center gap-3">
                  <div className="grid grid-cols-3 rounded-md bg-muted p-0.5 text-[12px]" role="radiogroup" aria-label={`Como mostrar a cor de ${a.nome}`}>
                    {ESTILOS.map((e) => (
                      <button
                        key={e.id}
                        type="button"
                        role="radio"
                        aria-checked={c.estilo === e.id}
                        title={e.ajuda}
                        onClick={() => definir(a.id, { ...c, estilo: e.id })}
                        className={cn("rounded px-2.5 py-1", c.estilo === e.id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
                      >
                        {e.rotulo}
                      </button>
                    ))}
                  </div>
                  {c.estilo === "fundo" && (
                    <div className="flex min-w-36 flex-1 items-center gap-2">
                      <span className="text-[11px] text-muted-foreground">Intensidade</span>
                      <Slider
                        value={[c.intensidade]}
                        min={0.04}
                        max={0.6}
                        step={0.01}
                        onValueChange={(v) => definir(a.id, { ...c, intensidade: Array.isArray(v) ? v[0] : v })}
                        aria-label={`Intensidade da cor de ${a.nome}`}
                      />
                    </div>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </>
  )
}

/** Miniatura de um cartão com o estilo escolhido. */
function PreviaAdm({ cor }: { cor?: CorAdm }) {
  return (
    <span className="relative block h-10 w-14 shrink-0 overflow-hidden rounded-md border border-border cartao" style={cor ? estiloCartaoAdm(cor) : undefined} aria-hidden>
      {cor && <CamadasAdm cor={cor} />}
      <span className="absolute top-2 left-3 h-1 w-6 rounded-full bg-foreground/70" />
      <span className="absolute top-4 left-3 h-1 w-4 rounded-full bg-muted-foreground/60" />
    </span>
  )
}

/* aplicado também no painel (painel-cliente) */

/** Borda colorida (o fundo do cartão por dentro, a pintura na borda). */
export function estiloCartaoAdm(cor: CorAdm): React.CSSProperties | undefined {
  if (cor.estilo !== "borda") return undefined
  const camada = cor.pintura.tipo === "solida" ? `linear-gradient(${pinturaCss(cor.pintura)}, ${pinturaCss(cor.pintura)})` : pinturaCss(cor.pintura)
  return { borderColor: "transparent", background: `var(--cartao-fundo) padding-box, ${camada} border-box` }
}

/** Faixa lateral ou fundo tingido (camadas posicionadas dentro do cartão, que precisa de relative + isolate). */
export function CamadasAdm({ cor }: { cor: CorAdm }) {
  if (cor.estilo === "faixa") return <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-1" style={{ background: pinturaCss(cor.pintura) }} />
  if (cor.estilo === "fundo") return <span aria-hidden className="pointer-events-none absolute inset-0 -z-10" style={{ background: pinturaCss(cor.pintura), opacity: cor.intensidade }} />
  return null
}

/** Bolinha com a cor da administradora (listas, histórico). */
export function MarcaAdm({ cor, className }: { cor?: CorAdm; className?: string }) {
  if (!cor) return null
  return <AmostraPintura pintura={cor.pintura} className={cn("size-2.5 rounded-full ring-0", className)} />
}

/* ── página inicial ── */

const ESCULTURA_ORIGINAL = gradiente(["#E9DCC8", "#B9A68A"], "linear", 90)

function PaginaInicial({ tema }: { tema: Tema }) {
  const l = tema.landing
  const setL = (patch: Partial<Tema["landing"]>) => mudar((t) => ({ ...t, landing: { ...t.landing, ...patch } }))
  const fundo = l.fundo ?? "#000000"
  return (
    <>
      <PreviaLanding tema={tema} />
      <Secao titulo="Escultura" ajuda="Tinge a forma da página inicial — também com gradiente.">
        <CampoPintura rotulo="Cor da escultura" padraoTexto="Original (bege)" valor={l.escultura} padrao={ESCULTURA_ORIGINAL} onChange={(p) => setL({ escultura: p })} />
        {l.escultura && (
          <div className="flex items-center gap-3">
            <span className="w-20 text-[11px] text-muted-foreground">Intensidade</span>
            <Slider value={[l.intensidade]} min={0.1} max={1} step={0.01} onValueChange={(v) => setL({ intensidade: Array.isArray(v) ? v[0] : v })} aria-label="Intensidade da cor da escultura" />
            <span className="w-10 text-right font-mono text-xs text-muted-foreground">{Math.round(l.intensidade * 100)}%</span>
          </div>
        )}
      </Secao>
      <Secao titulo="Cores da página">
        <CampoPintura rotulo="Fundo" padraoTexto="Preto" valor={l.fundo ? solida(l.fundo) : null} padrao={solida("#000000")} tipos={["solida"]} semAlfa onChange={(p) => setL({ fundo: p ? p.paradas[0].cor : null })} />
        <CampoPintura rotulo="Palavra ao fundo (“lastro”)" padraoTexto="Quase invisível" valor={l.palavra} padrao={solida("#F1EFEA", 0.05)} tipos={["solida"]} onChange={(p) => setL({ palavra: p })} />
        <CampoPintura
          rotulo="Destaque do título"
          padraoTexto="Mesma cor do texto"
          valor={l.destaque ? solida(l.destaque) : null}
          padrao={solida(contraste(fundo, "#F1EFEA") > contraste(fundo, "#151514") ? "#F1EFEA" : "#151514")}
          tipos={["solida"]}
          semAlfa
          onChange={(p) => setL({ destaque: p ? p.paradas[0].cor : null })}
        />
      </Secao>
      <Link href="/" className="text-center text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
        Abrir a página inicial
      </Link>
    </>
  )
}

/** Prévia estática: a escultura recortada, tingida por uma máscara com a pintura escolhida. */
function PreviaLanding({ tema }: { tema: Tema }) {
  const l = tema.landing
  const mascara = { maskImage: "url(/hero/escultura-recorte.webp)", maskSize: "contain", maskRepeat: "no-repeat", maskPosition: "center" } as React.CSSProperties
  return (
    <div className="relative h-32 overflow-hidden rounded-lg border border-border" style={{ background: l.fundo ?? "#000" }} aria-label="Prévia da página inicial">
      <span
        className="absolute inset-0 grid place-items-center text-6xl font-semibold tracking-tighter"
        style={{ color: l.palavra ? pinturaCss(l.palavra) : "rgba(241,239,234,.05)" }}
        aria-hidden
      >
        lastro
      </span>
      {/* eslint-disable-next-line @next/next/no-img-element -- prévia estática pequena */}
      <img src="/hero/escultura-recorte.webp" alt="" className="absolute inset-0 size-full object-contain p-2" />
      {l.escultura && (
        <span
          className="absolute inset-2"
          style={{ ...mascara, background: pinturaCss(l.escultura), mixBlendMode: "color", opacity: l.intensidade }}
          aria-hidden
        />
      )}
    </div>
  )
}
