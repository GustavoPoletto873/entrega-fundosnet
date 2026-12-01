"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import {
  ArrowRightIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleDotIcon,
  CopyIcon,
  FolderIcon,
  FolderInputIcon,
  InfoIcon,
  Loader2Icon,
  LockIcon,
  MinusIcon,
  PackageIcon,
  PlayIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { cn } from "@/lib/utils"
import type { AdmPainel, Painel, PastaInfo, TipoExecucao } from "@/lib/servico"
import { ExecutarDialog, type AlvoExecucao } from "./executar-dialog"
import { usePainel } from "./nuvem/use-painel"
import { useTema } from "./tema/use-tema"
import { CamadasAdm, MarcaAdm, estiloCartaoAdm } from "./tema/personalizar"
import { CartaoDrive, PilulaDrive } from "./nuvem/cartao-drive"
import { TIPOS_NUVEM, iniciarExecucaoNuvem } from "./nuvem/runner"
import { driveAtual } from "./nuvem/drive"
import { DialogoLote, FilaAtiva, passosDoLote, useFila } from "./lote"
import { DialogoMover, type AlvoMover } from "./mover"
import { StatusJobBadge } from "./status-badge"
import { TIPO_ROTULO, formatarQuando, haQuanto, resumoContagem, rotuloModo } from "./rotulos"
import {
  contarProblemas,
  etapasDe,
  grupoDe,
  prioridade,
  problemasDe,
  proximoPasso,
  resumoGeral,
  soCarregando,
  type Comando,
  type Etapa,
  type EstadoEtapa,
  type GrupoProblema,
  type ItemProblema,
  type Passo,
} from "./etapas"

/* ───────────────────────────────────────────────────────────────────── */

export function PainelCliente() {
  const router = useRouter()
  const [alvo, setAlvo] = React.useState<AlvoExecucao | null>(null)
  // administradora no painel lateral (o id, para os dados seguirem ao vivo); fechar mantém o id durante a animação
  const [lateral, setLateral] = React.useState<{ id: string | null; aberto: boolean }>({ id: null, aberto: false })
  const abrir = (id: string) => setLateral({ id, aberto: true })
  const fechar = () => setLateral((l) => ({ ...l, aberto: false }))
  // sempre ao vivo (o servidor responde do cache e confere em segundo plano); publicado, o navegador lê o Drive
  const { dados: painel, erro, carregando, recarregar, drive } = usePainel()

  async function simular(adm: AdmPainel, tipo: TipoExecucao) {
    try {
      if (painel?.nuvem) {
        if (!(TIPOS_NUVEM as readonly string[]).includes(tipo)) throw new Error(`${TIPO_ROTULO[tipo]} ainda só roda no app do computador`)
        router.push(`/execucoes/${iniciarExecucaoNuvem({ tipo: tipo as (typeof TIPOS_NUVEM)[number], adm: adm.id, modo: "simular" })}`)
        return
      }
      const r = await fetch("/api/execucoes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tipo, adm: adm.id, modo: "simular" }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.erro || `HTTP ${r.status}`)
      router.push(`/execucoes/${j.id}`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    }
  }

  // a confirmação abre por cima da página (o painel lateral fecha antes, para não empilhar duas janelas)
  /** Copia para a pasta certa os relatórios que a conferência Monday × pasta achou em outro lugar (nunca sobrescreve). */
  async function copiarRelatorios(adm: AdmPainel) {
    const achados = (adm.cobertura?.faltando ?? []).filter((f) => f.situacao === "achado" && f.origem && f.destino)
    if (!achados.length) return
    const aviso = toast.loading(`Copiando ${achados.length} relatório(s)…`)
    try {
      let copiados = 0
      if (painel?.nuvem) {
        // publicado: o servidor não enxerga o Drive — o navegador copia
        const drive = driveAtual()
        const igual = (a: string, b: string) => a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase()
        for (const f of achados) {
          const nome = f.origem!.split("/").pop()!
          if ((await drive.listarArquivos(f.destino!)).some((x) => igual(x, nome))) continue
          await drive.gravar(f.destino!, nome, await drive.ler(f.origem!))
          copiados++
        }
      } else {
        const r = await fetch("/api/arquivos/copiar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ adm: adm.id }) })
        const j = await r.json()
        if (!r.ok) throw new Error(j.erro || `HTTP ${r.status}`)
        copiados = j.copiados
      }
      toast.success(copiados ? `${copiados} relatório(s) copiado(s) para a pasta certa` : "Nada a copiar: já estavam lá", { id: aviso })
      recarregar("?forcar=1")
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e), { id: aviso })
    }
  }

  // "fazer tudo de uma vez": os passos de um clique de todos os clientes, em sequência
  const fila = useFila()
  const [loteAberto, setLoteAberto] = React.useState(false)
  const lote = React.useMemo(() => (painel ? passosDoLote(painel) : []), [painel])

  const executar = (adm: AdmPainel, c: Pick<Comando, "canal" | "modo">) => {
    fechar()
    setAlvo({ adm, tipo: c.canal, modoInicial: c.modo })
  }

  const grupos = React.useMemo(() => {
    const g = { atencao: [] as AdmPainel[], emDia: [] as AdmPainel[], aguardando: [] as AdmPainel[], parado: [] as AdmPainel[] }
    if (painel) {
      for (const a of painel.administradoras) g[grupoDe(a, painel)].push(a)
      // sort estável: dentro da mesma prioridade, a ordem da configuração
      g.atencao.sort((x, y) => prioridade(x, painel) - prioridade(y, painel))
    }
    return g
  }, [painel])

  return (
    <div className="grid gap-8">
      <Cabecalho
        painel={painel}
        carregando={carregando}
        onAtualizar={() => recarregar("?forcar=1")}
        drive={painel?.nuvem ? <PilulaDrive estado={drive} raiz={painel.trimestre.pastaBase} onMudou={() => recarregar()} /> : null}
        driveOk={!painel?.nuvem || drive.tipo === "conectado"}
        lote={fila.rodando ? 0 : lote.length}
        onLote={() => setLoteAberto(true)}
      />

      <FilaAtiva />

      {erro && <Aviso tom="erro">Não foi possível carregar o painel: {erro}</Aviso>}
      {painel?.nuvem && drive.tipo !== "conectado" && <CartaoDrive estado={drive} raiz={painel.trimestre.pastaBase} onConectou={() => recarregar()} />}
      {painel?.nuvem && drive.tipo === "conectado" && !painel.trimestre.baseExiste && (
        <Aviso tom="aviso">A pasta conectada não parece ser a do trimestre ({painel.trimestre.rotulo}). Troque a pasta em “Conexões”, no topo.</Aviso>
      )}
      {painel && !painel.nuvem && !painel.trimestre.baseExiste && (
        <Aviso tom="aviso">
          A pasta do trimestre não foi encontrada: <span className="font-mono">{painel.trimestre.pastaBase}</span>. O Google Drive está conectado?
        </Aviso>
      )}
      {!painel && !erro && <Esqueleto />}

      {painel && (
        <>
          <section className="grid gap-2.5" aria-label="Precisa de você">
            {grupos.atencao.length ? (
              grupos.atencao.map((a) => <LinhaAdm key={a.id} adm={a} painel={painel} onAbrir={() => abrir(a.id)} onExecutar={(c) => executar(a, c)} onCopiar={() => copiarRelatorios(a)} />)
            ) : (
              <div className="cartao flex items-center gap-3 rounded-xl border border-ok/30 px-5 py-6 text-sm">
                <CheckCircle2Icon className="size-5 text-ok" aria-hidden />
                Nada para fazer agora. Quando chegar relatório novo na pasta, ele aparece aqui.
              </div>
            )}
          </section>

          {(grupos.emDia.length > 0 || grupos.aguardando.length > 0 || grupos.parado.length > 0) && (
            <section className="grid gap-5 border-t border-border/60 pt-5 text-sm sm:grid-cols-3">
              {grupos.emDia.length > 0 && (
                <ListaCurta titulo="Em dia" adms={grupos.emDia} ok onAbrir={abrir} />
              )}
              {grupos.aguardando.length > 0 && <ListaCurta titulo="Aguardando" adms={grupos.aguardando} onAbrir={abrir} painel={painel} />}
              {grupos.parado.length > 0 && <ListaCurta titulo="Sem relatórios ainda" adms={grupos.parado} onAbrir={abrir} painel={painel} />}
            </section>
          )}
        </>
      )}

      <PainelAdm
        id={lateral.id}
        aberto={lateral.aberto}
        painel={painel}
        onClose={fechar}
        onExecutar={executar}
        onSimular={(adm, t) => (fechar(), simular(adm, t))}
        onCopiar={copiarRelatorios}
        onMudou={() => recarregar("?forcar=1")}
      />
      <ExecutarDialog alvo={alvo} painel={painel} onClose={() => setAlvo(null)} />
      {painel && <DialogoLote passos={lote} painel={painel} aberto={loteAberto} onClose={() => setLoteAberto(false)} onTerminou={() => recarregar("?forcar=1")} />}
    </div>
  )
}

/* ── topo ──────────────────────────────────────────────────────────── */

function Cabecalho({
  painel,
  carregando,
  onAtualizar,
  drive,
  driveOk,
  lote,
  onLote,
}: {
  painel: Painel | null
  carregando: boolean
  onAtualizar: () => void
  drive: React.ReactNode
  driveOk: boolean
  /** quantos passos de um clique dá para rodar juntos (0 = esconde o botão) */
  lote: number
  onLote: () => void
}) {
  const r = painel ? resumoGeral(painel) : null
  const atencao = painel ? painel.administradoras.filter((a) => grupoDe(a, painel) === "atencao") : []
  // quem só está carregando não "precisa de você" (ainda): o título diz que está conferindo
  const precisam = atencao.filter((a) => !soCarregando(a, painel!)).length
  const lendo = atencao.length - precisam
  const pct = r && r.ativos ? Math.round((r.emDia / r.ativos) * 100) : 0
  return (
    <header className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-xs tracking-[0.12em] text-muted-foreground uppercase">
          {painel ? `${painel.trimestre.rotulo} · ref ${painel.trimestre.dataReferencia}` : "Informe trimestral"}
        </p>
        <div className="flex items-center gap-1.5">
          {painel && <Conexoes painel={painel} drive={drive} driveOk={driveOk} />}
          {painel && (
            <span className="hidden items-center gap-1.5 px-2 text-xs text-muted-foreground sm:flex" title="Atualiza sozinho a cada 10 s">
              <span className="size-1.5 animate-pulse rounded-full bg-ok" aria-hidden />
              {new Date(painel.geradoEm).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
            </span>
          )}
          <Button variant="ghost" size="icon-sm" onClick={onAtualizar} disabled={carregando} title="Atualizar agora">
            <RefreshCwIcon className={cn(carregando && "animate-spin")} />
            <span className="sr-only">Atualizar agora</span>
          </Button>
        </div>
      </div>

      <div className="grid gap-3">
        <h1 className="text-4xl font-medium tracking-tight">
          {!r ? (
            <>
              Painel <span className="font-serif font-normal italic text-muted-foreground">de entrega</span>
            </>
          ) : !precisam && lendo ? (
            <>
              Conferindo <span className="font-serif font-normal italic text-muted-foreground">o trimestre…</span>
            </>
          ) : precisam ? (
            <>
              {precisam} {precisam === 1 ? "cliente" : "clientes"}{" "}
              <span className="font-serif font-normal italic text-muted-foreground">{precisam === 1 ? "precisa" : "precisam"} de você</span>
            </>
          ) : (
            <>
              Tudo <span className="font-serif font-normal italic text-muted-foreground">em dia</span>
            </>
          )}
        </h1>
        {r && r.ativos > 0 && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-muted-foreground">
            <span className="flex items-center gap-2.5">
              <span className="h-1.5 w-28 overflow-hidden rounded-full bg-ok/15" role="meter" aria-valuenow={r.emDia} aria-valuemin={0} aria-valuemax={r.ativos} aria-label="Clientes concluídos">
                <span className="block h-full rounded-full bg-ok transition-[width]" style={{ width: `${pct}%` }} />
              </span>
              {r.emDia} de {r.ativos} concluídos
            </span>
            {r.passos > 0 && (
              <span className="flex items-center gap-1.5">
                <PlayIcon className="size-3.5 text-info" aria-hidden />
                {r.passos} {r.passos === 1 ? "passo pronto" : "passos prontos"} para rodar
              </span>
            )}
            {lote >= 2 && (
              <Button size="xs" onClick={onLote} className="gap-1">
                <PlayIcon className="size-3" />
                Fazer {lote} de uma vez
              </Button>
            )}
            {r.conferir > 0 && (
              <span className="flex items-center gap-1.5">
                <TriangleAlertIcon className="size-3.5 text-aviso" aria-hidden />
                {r.conferir} {r.conferir === 1 ? "item" : "itens"} para conferir à mão
              </span>
            )}
          </div>
        )}
      </div>
    </header>
  )
}

/** Conexões num botão só: quieto quando está tudo ok, abre a lista ao clicar. */
function Conexoes({ painel, drive, driveOk }: { painel: Painel; drive: React.ReactNode; driveOk: boolean }) {
  const fnet = painel.administradoras.filter((a) => a.credencial !== null)
  const credOk = fnet.filter((a) => a.credencial).length
  const ext = painel.administradoras.filter((a) => a.monday)
  const comGrupo = ext.filter((a) => a.monday?.grupoExiste).length
  const interno = painel.administradoras.find((a) => a.interno)?.interno
  const itens = [
    { nome: "Fundos.NET", ok: credOk === fnet.length, texto: `${credOk}/${fnet.length} contas` },
    { nome: "Boards EXT", ok: painel.monday.token, texto: painel.monday.token ? `${comGrupo}/${ext.length} com o grupo do trimestre` : "sem token" },
    { nome: "Quadro interno", ok: !!interno && !interno.erro, texto: interno?.erro ? "falha ao ler" : interno?.atualizadoEm ? `lido ${haQuanto(interno.atualizadoEm, painel.geradoEm)}` : "lendo…" },
    {
      nome: "Cadastro CVM",
      ok: !!painel.cvm?.baixadoEm && !painel.cvm.copiaAntiga,
      texto: painel.cvm?.baixadoEm
        ? `de ${dataCurta(painel.cvm.publicadoEm ?? painel.cvm.baixadoEm)}${painel.cvm.copiaAntiga ? " (CVM fora do ar)" : ""}`
        : painel.cvm?.erro
          ? "falha ao baixar"
          : "baixando…",
    },
    { nome: "E-mail", ok: painel.email.senha, texto: painel.email.senha ? painel.email.remetente : "aguardando senha" },
  ]
  const falhas = itens.filter((i) => !i.ok).length + (driveOk ? 0 : 1)
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button variant="ghost" size="sm" className={cn("gap-1.5 text-xs font-normal", falhas ? "text-aviso hover:text-aviso" : "text-muted-foreground")} />
        }
      >
        {falhas ? <TriangleAlertIcon className="size-3.5" aria-hidden /> : <CheckIcon className="size-3.5 text-ok" aria-hidden />}
        {falhas ? `${falhas} ${falhas === 1 ? "conexão pendente" : "conexões pendentes"}` : "Conexões ok"}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <ul className="grid gap-1.5 [&>li]:w-full [&>li]:justify-start [&>li]:rounded-md [&>li]:border-0 [&>li]:bg-transparent [&>li]:px-1">
          {drive}
          {itens.map((p) => (
            <li key={p.nome} className="flex items-center gap-2 px-1 py-0.5 text-xs">
              {p.ok ? <CheckIcon className="size-3.5 shrink-0 text-ok" aria-hidden /> : <TriangleAlertIcon className="size-3.5 shrink-0 text-aviso" aria-hidden />}
              <span className="font-medium">{p.nome}</span>
              <span className="ml-auto truncate text-muted-foreground">{p.texto}</span>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}

/* ── linha de administradora ───────────────────────────────────────── */

function LinhaAdm({
  adm,
  painel,
  onAbrir,
  onExecutar,
  onCopiar,
}: {
  adm: AdmPainel
  painel: Painel
  onAbrir: () => void
  onExecutar: (c: Comando) => void
  onCopiar: () => void
}) {
  const cor = useTema().adms[adm.id]
  const passo = proximoPasso(adm, painel)
  const conferir = contarProblemas(adm)
  const grave = (adm.conferencia?.divergentes.length ?? 0) > 0
  const frase = passo.tipo === "nada" && conferir ? `${conferir} ${conferir === 1 ? "item" : "itens"} para conferir antes de seguir` : passo.frase

  return (
    // relative + isolate: a cor da administradora (faixa/fundo) fica em camadas atrás do conteúdo
    <article
      className="cartao relative isolate overflow-hidden rounded-xl border border-border transition-colors hover:border-foreground/25"
      style={cor ? estiloCartaoAdm(cor) : undefined}
    >
      {cor && <CamadasAdm cor={cor} />}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 py-3 pr-2 pl-4">
        <button type="button" onClick={onAbrir} className="flex min-w-56 flex-1 items-center gap-4 text-left outline-none focus-visible:underline">
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 text-[15px] font-medium">
              <MarcaAdm cor={cor} />
              {adm.nome}
            </span>
            <span className="flex min-w-0 items-center gap-1.5 text-[13px] text-muted-foreground">
              {passo.tipo === "carregando" && <Loader2Icon className="size-3 shrink-0 animate-spin" aria-hidden />}
              <span className="truncate">{frase}</span>
            </span>
          </span>
          <MiniEtapas etapas={etapasDe(adm, painel)} />
        </button>
        <div className="ml-auto flex items-center gap-1.5">
          {conferir > 0 && (
            <button
              type="button"
              onClick={onAbrir}
              className={cn(
                "inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors",
                grave ? "border-erro/35 text-erro hover:bg-erro/10" : "border-aviso/35 text-aviso hover:bg-aviso/10"
              )}
              title="Ver o que conferir"
            >
              {grave ? <ShieldAlertIcon className="size-3.5" aria-hidden /> : <TriangleAlertIcon className="size-3.5" aria-hidden />}
              {conferir} para conferir
            </button>
          )}
          <BotaoPasso passo={passo} onExecutar={onExecutar} onCopiar={onCopiar} />
          <Button variant="ghost" size="icon-sm" onClick={onAbrir} title="Abrir detalhes" className="text-muted-foreground">
            <ChevronRightIcon />
            <span className="sr-only">Abrir detalhes de {adm.nome}</span>
          </Button>
        </div>
      </div>
      {passo.tipo === "ver" && (
        <span className="absolute inset-x-0 bottom-0 h-0.5 bg-info/15" aria-hidden>
          <span
            className={cn("block h-full bg-info transition-[width]", !passo.progresso.total && "w-1/3 animate-pulse")}
            style={passo.progresso.total ? { width: `${Math.round((passo.progresso.valor / passo.progresso.total) * 100)}%` } : undefined}
          />
        </span>
      )}
    </article>
  )
}

const COR_ETAPA: Record<EstadoEtapa, string> = {
  feito: "bg-ok",
  acao: "bg-info",
  aviso: "bg-aviso",
  bloqueado: "bg-muted-foreground/25",
  erro: "bg-erro",
  vazio: "bg-border",
  rodando: "bg-info animate-pulse",
  carregando: "bg-muted-foreground/25 animate-pulse",
}

/** As etapas em tracinhos coloridos: dá para ver o andamento sem ler nada (o texto fica no título e no painel). */
function MiniEtapas({ etapas }: { etapas: Etapa[] }) {
  return (
    <span className="hidden shrink-0 items-center gap-1 md:flex" aria-label={etapas.map((e) => `${e.titulo}: ${e.resumo}`).join("; ")} role="img">
      {etapas.map((e) => (
        <span key={e.id} className={cn("h-1.5 w-7 rounded-full", COR_ETAPA[e.estado])} title={`${e.titulo}: ${e.resumo}`} />
      ))}
    </span>
  )
}

function BotaoPasso({ passo, onExecutar, onCopiar, className }: { passo: Passo; onExecutar: (c: Comando) => void; onCopiar: () => void; className?: string }) {
  switch (passo.tipo) {
    case "copiar":
      return (
        <Button size="sm" className={cn("min-w-36 justify-center", className)} onClick={onCopiar} title={passo.frase}>
          <CopyIcon />
          {passo.rotulo}
        </Button>
      )
    case "executar":
      return (
        <Button size="sm" className={cn("min-w-36 justify-center", className)} onClick={() => onExecutar(passo)}>
          {passo.rotulo}
          <ArrowRightIcon />
        </Button>
      )
    case "ver":
      return (
        <Link href={passo.href} className={cn(buttonVariants({ size: "sm", variant: "outline" }), "min-w-36 justify-center border-info/40 text-info", className)}>
          <Loader2Icon className="animate-spin" />
          {passo.rotulo}
          {passo.progresso.total > 0 && (
            <span className="font-mono text-[11px] opacity-80">
              {passo.progresso.valor}/{passo.progresso.total}
            </span>
          )}
        </Link>
      )
    case "manual":
      // sem nada para copiar (ex.: senha a trocar): só o aviso, sem botão que não faz nada
      if (!passo.copiar)
        return (
          <span className={cn("inline-flex h-7 min-w-36 items-center justify-center gap-1.5 rounded-md border border-erro/40 px-2.5 text-xs text-erro", className)} title={passo.frase}>
            <LockIcon className="size-3.5" aria-hidden />
            {passo.rotulo}
          </span>
        )
      return (
        <Button
          size="sm"
          variant="outline"
          className={cn("min-w-36 justify-center", className)}
          title={passo.frase}
          onClick={() => passo.copiar && copiar(passo.copiar, `“${passo.copiar}” copiado — crie o grupo no Monday`)}
        >
          <CopyIcon />
          {passo.rotulo}
        </Button>
      )
    default:
      return null
  }
}

function ListaCurta({ titulo, adms, ok, onAbrir, painel }: { titulo: string; adms: AdmPainel[]; ok?: boolean; onAbrir: (id: string) => void; painel?: Painel }) {
  const tema = useTema()
  return (
    <div className="grid content-start gap-2">
      <h2 className="text-[11px] font-medium tracking-[0.12em] text-muted-foreground uppercase">{titulo}</h2>
      <ul className="flex flex-wrap gap-1.5">
        {adms.map((a) => (
          <li key={a.id}>
            <button
              type="button"
              onClick={() => onAbrir(a.id)}
              // o motivo (ex.: "Pacote EXT: espera 5 relatórios do Monday") ao passar o mouse
              title={painel ? proximoPasso(a, painel).frase : undefined}
              className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border px-3 text-xs text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
            >
              {ok ? <CheckIcon className="size-3.5 text-ok" aria-hidden /> : <MarcaAdm cor={tema.adms[a.id]} />}
              {a.nome}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/* ── painel lateral de uma administradora ──────────────────────────── */

function PainelAdm({
  id,
  aberto,
  painel,
  onClose,
  onExecutar,
  onSimular,
  onCopiar,
  onMudou,
}: {
  id: string | null
  aberto: boolean
  painel: Painel | null
  onClose: () => void
  onExecutar: (adm: AdmPainel, c: Pick<Comando, "canal" | "modo">) => void
  onSimular: (adm: AdmPainel, t: TipoExecucao) => void
  onCopiar: (adm: AdmPainel) => void
  onMudou: () => void
}) {
  const adm = painel?.administradoras.find((a) => a.id === id) ?? null
  return (
    <Sheet open={aberto && !!adm} onOpenChange={(v) => !v && onClose()}>
      {adm && painel && (
        <ConteudoAdm adm={adm} painel={painel} onExecutar={(c) => onExecutar(adm, c)} onSimular={(t) => onSimular(adm, t)} onCopiar={() => onCopiar(adm)} onMudou={onMudou} />
      )}
    </Sheet>
  )
}

function ConteudoAdm({
  adm,
  painel,
  onExecutar,
  onSimular,
  onCopiar,
  onMudou,
}: {
  adm: AdmPainel
  painel: Painel
  onExecutar: (c: Pick<Comando, "canal" | "modo">) => void
  onSimular: (t: TipoExecucao) => void
  onCopiar: () => void
  onMudou: () => void
}) {
  const cor = useTema().adms[adm.id]
  // "Mover" abre por cima do painel lateral (que continua aberto atrás)
  const [mover, setMover] = React.useState<AlvoMover | null>(null)
  const aoMover = (g: GrupoProblema, itens: ItemProblema[]) => setMover({ titulo: g.titulo, itens })
  const etapas = etapasDe(adm, painel)
  const passo = proximoPasso(adm, painel)
  const todos = problemasDe(adm)
  // "info" (ex.: fundo ainda sem relatório) aparece à parte e não conta como "para conferir"
  const grupos = todos.filter((g) => g.tom !== "info")
  const informativos = todos.filter((g) => g.tom === "info")
  const n = grupos.reduce((s, g) => s + g.itens.length, 0)
  const temDivergencia = grupos.some((g) => g.tom === "erro")

  return (
    <SheetContent side="right" className="w-full gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
      <SheetHeader className="border-b border-border pr-12 pb-4">
        <SheetTitle className="flex items-center gap-2 text-lg">
          <MarcaAdm cor={cor} className="size-3" />
          {adm.nome}
        </SheetTitle>
        <SheetDescription className="text-[13px]">{passo.tipo === "nada" && n ? `${n} ${n === 1 ? "item" : "itens"} para conferir antes de seguir` : passo.frase}</SheetDescription>
        {(passo.tipo === "executar" || passo.tipo === "ver" || passo.tipo === "manual" || passo.tipo === "copiar") && (
          <div className="pt-3">
            <BotaoPasso passo={passo} onExecutar={onExecutar} onCopiar={onCopiar} className="w-full sm:w-auto" />
          </div>
        )}
      </SheetHeader>

      <div className="grid flex-1 grid-cols-1 content-start gap-7 overflow-y-auto px-4 py-5">
        <Bloco titulo="Passo a passo">
          <ol className="grid grid-cols-1">
            {etapas.map((e, i) => (
              <LinhaEtapa
                key={e.id}
                e={e}
                ultima={i === etapas.length - 1}
                // o botão do topo já faz o próximo passo: não repete na etapa
                repetido={(passo.tipo === "executar" && e.comando?.canal === passo.canal && e.comando.modo === passo.modo) || (passo.tipo === "copiar" && !!e.copiar)}
                onComando={onExecutar}
                onCopiar={onCopiar}
              />
            ))}
          </ol>
        </Bloco>

        {n > 0 && (
          <Bloco titulo={`Para conferir · ${n}`}>
            <div className="grid grid-cols-1 gap-3">
              {grupos.map((g) => (
                <CaixaProblema key={g.id} g={g} onMover={(itens) => aoMover(g, itens)} />
              ))}
            </div>
            {temDivergencia && (
              <p className="text-xs leading-relaxed text-muted-foreground">
                Está certo assim? Na hora de executar dá para liberar o fundo só daquela vez.
              </p>
            )}
          </Bloco>
        )}

        {informativos.length > 0 && (
          <Bloco titulo="Para saber">
            {informativos.map((g) => (
              <CaixaProblema key={g.id} g={g} onMover={(itens) => aoMover(g, itens)} />
            ))}
          </Bloco>
        )}

        <details className="group grid grid-cols-1 gap-4">
          <summary className="flex cursor-pointer items-center gap-1.5 text-[11px] font-medium tracking-[0.12em] text-muted-foreground uppercase marker:content-none hover:text-foreground">
            <ChevronDownIcon className="size-3.5 -rotate-90 transition-transform group-open:rotate-0" aria-hidden />
            Mais informações
          </summary>
          <MaisInformacoes adm={adm} painel={painel} onSimular={onSimular} onExecutar={onExecutar} />
        </details>
      </div>
      <DialogoMover alvo={mover} painel={painel} onClose={() => setMover(null)} onMudou={onMudou} />
    </SheetContent>
  )
}

function Bloco({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="grid grid-cols-1 gap-3">
      <h3 className="text-[11px] font-medium tracking-[0.12em] text-muted-foreground uppercase">{titulo}</h3>
      {children}
    </section>
  )
}

const ESTADO: Record<EstadoEtapa, { icone: React.ElementType; cor: string; anel: string; rotulo: string }> = {
  feito: { icone: CheckIcon, cor: "text-ok", anel: "border-ok/40 bg-ok/10", rotulo: "concluído" },
  acao: { icone: CircleDotIcon, cor: "text-info", anel: "border-info/50 bg-info/10", rotulo: "pronto para rodar" },
  aviso: { icone: TriangleAlertIcon, cor: "text-aviso", anel: "border-aviso/40 bg-aviso/10", rotulo: "atenção" },
  bloqueado: { icone: LockIcon, cor: "text-muted-foreground", anel: "border-border bg-muted/40", rotulo: "esperando" },
  erro: { icone: XIcon, cor: "text-erro", anel: "border-erro/40 bg-erro/10", rotulo: "erro" },
  vazio: { icone: MinusIcon, cor: "text-muted-foreground/50", anel: "border-border/60", rotulo: "sem itens" },
  rodando: { icone: Loader2Icon, cor: "text-info", anel: "border-info/50 bg-info/10", rotulo: "em andamento" },
  carregando: { icone: Loader2Icon, cor: "text-muted-foreground", anel: "border-border", rotulo: "carregando" },
}

/** Uma etapa na vertical: bolinha de estado, o que falta numa frase e o botão que resolve (se houver). */
function LinhaEtapa({
  e,
  ultima,
  repetido,
  onComando,
  onCopiar,
}: {
  e: Etapa
  ultima: boolean
  repetido: boolean
  onComando: (c: Comando) => void
  onCopiar: () => void
}) {
  const s = ESTADO[e.estado]
  const Icone = s.icone
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3">
      <span className="flex flex-col items-center">
        <span className={cn("grid size-7 shrink-0 place-items-center rounded-full border", s.anel)} title={s.rotulo}>
          <Icone className={cn("size-3.5", s.cor, (e.estado === "rodando" || e.estado === "carregando") && "animate-spin")} aria-hidden />
        </span>
        {!ultima && <span aria-hidden className={cn("w-px flex-1", e.estado === "feito" ? "bg-ok/40" : "bg-border")} />}
      </span>
      <span className={cn("min-w-0 pt-1", !ultima && "pb-4")}>
        <span className="block text-sm font-medium">{e.titulo}</span>
        <span className="block text-[13px] text-muted-foreground">
          <span className="sr-only">{s.rotulo}: </span>
          {e.resumo}
        </span>
        {e.medidor && e.medidor.total > 0 && <Medidor {...e.medidor} />}
      </span>
      <span className="pt-0.5">
        {e.copiar && !repetido && (
          <Button size="sm" variant="outline" onClick={onCopiar}>
            Copiar
          </Button>
        )}
        {e.comando && !repetido && (
          <Button size="sm" variant="outline" onClick={() => onComando(e.comando!)}>
            {e.comando.rotulo}
          </Button>
        )}
      </span>
    </li>
  )
}

/** Medidor fino: trilha num tom mais claro da mesma cor do preenchimento. */
function Medidor({ valor, total }: { valor: number; total: number }) {
  const pct = Math.max(0, Math.min(100, Math.round((valor / total) * 100)))
  return (
    <span className="mt-1.5 flex items-center gap-2">
      <span className="block h-1 w-28 overflow-hidden rounded-full bg-info/15" role="meter" aria-valuenow={valor} aria-valuemin={0} aria-valuemax={total}>
        <span className="block h-full rounded-full bg-info" style={{ width: `${pct}%` }} />
      </span>
      <span className="font-mono text-[10.5px] text-muted-foreground">
        {valor}/{total}
      </span>
    </span>
  )
}

const VISIVEIS = 5

const TOM_CAIXA: Record<GrupoProblema["tom"], { borda: string; fundo: string; texto: string }> = {
  erro: { borda: "border-erro/30", fundo: "bg-erro/5", texto: "text-erro" },
  aviso: { borda: "border-aviso/30", fundo: "bg-aviso/5", texto: "text-aviso" },
  info: { borda: "border-border", fundo: "bg-muted/30", texto: "text-foreground/80" },
}

/** Um tipo de problema: o que fazer numa frase e os itens (fundo + porquê), com os arquivos para achar na pasta. */
function CaixaProblema({ g, onMover }: { g: GrupoProblema; onMover: (itens: ItemProblema[]) => void }) {
  const [todos, setTodos] = React.useState(false)
  const itens = todos ? g.itens : g.itens.slice(0, VISIVEIS)
  // "Mover todos" quando há vários e o app já sabe o que fazer com cada um (no PDF repetido a pessoa escolhe qual sai)
  const moviveis = g.itens.filter((i) => i.mover?.marcados)
  return (
    <section className={cn("overflow-hidden rounded-lg border", TOM_CAIXA[g.tom].borda)}>
      <header className={cn("grid gap-0.5 px-3 py-2.5", TOM_CAIXA[g.tom].fundo)}>
        <h4 className={cn("flex items-center gap-2 text-[13px] font-medium", TOM_CAIXA[g.tom].texto)}>
          {g.tom === "erro" ? (
            <ShieldAlertIcon className="size-3.5 shrink-0" aria-hidden />
          ) : g.tom === "info" ? (
            <InfoIcon className="size-3.5 shrink-0" aria-hidden />
          ) : (
            <TriangleAlertIcon className="size-3.5 shrink-0" aria-hidden />
          )}
          {g.titulo}
          <span className="font-mono text-[11px] opacity-80">{g.itens.length}</span>
          {moviveis.length > 1 && (
            <Button size="xs" variant="outline" className="ml-auto bg-background/60" onClick={() => onMover(moviveis)}>
              <FolderInputIcon data-icon="inline-start" aria-hidden />
              Mover {moviveis.length}
            </Button>
          )}
        </h4>
        <p className="text-xs leading-relaxed text-muted-foreground">{g.dica}</p>
      </header>
      <ul className="divide-y divide-border/60">
        {itens.map((i) => (
          <li key={i.chave} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 px-3 py-2 text-xs" title={i.completo}>
            <span className="grid min-w-0 gap-0.5">
              <span className="flex min-w-0 items-baseline gap-2">
                <span className="truncate text-[13px] text-foreground/90">{i.titulo}</span>
                {i.cnpj && (
                  <button
                    type="button"
                    onClick={() => copiar(cnpjFormatado(i.cnpj!), "CNPJ copiado")}
                    className="ml-auto shrink-0 font-mono text-[10.5px] text-muted-foreground hover:text-foreground"
                    title="Copiar CNPJ"
                  >
                    {cnpjFormatado(i.cnpj)}
                  </button>
                )}
              </span>
              {(i.detalhe || i.nota) && (
                <span className="text-muted-foreground">
                  {i.detalhe}
                  {i.nota && <span className="text-aviso"> · {i.nota}</span>}
                </span>
              )}
              {i.arquivos.map((a) => (
                <span key={a} className="truncate font-mono text-[10.5px] text-muted-foreground/80" title={a}>
                  {a}
                </span>
              ))}
            </span>
            {i.mover && (
              <Button size="xs" variant="ghost" className="text-muted-foreground hover:text-foreground" onClick={() => onMover([i])} title="Mover o PDF para a pasta certa (ou outra)">
                <FolderInputIcon data-icon="inline-start" aria-hidden />
                Mover
              </Button>
            )}
          </li>
        ))}
      </ul>
      {g.itens.length > VISIVEIS && (
        <button type="button" onClick={() => setTodos((v) => !v)} className="w-full border-t border-border/60 px-3 py-2 text-left text-xs text-muted-foreground hover:text-foreground">
          {todos ? "Mostrar menos" : `Mostrar mais ${g.itens.length - VISIVEIS}`}
        </button>
      )}
    </section>
  )
}

function MaisInformacoes({
  adm,
  painel,
  onSimular,
  onExecutar,
}: {
  adm: AdmPainel
  painel: Painel
  onSimular: (t: TipoExecucao) => void
  onExecutar: (c: Pick<Comando, "canal" | "modo">) => void
}) {
  // publicado: e-mail e Monday por fundo ainda só no app do computador
  const disponivel = (t: TipoExecucao) => !painel.nuvem || (TIPOS_NUVEM as readonly string[]).includes(t)
  return (
    <div className="grid grid-cols-1 gap-6 pl-5">
      <div className="grid grid-cols-1 gap-2">
        <h4 className="text-xs text-muted-foreground">Pastas</h4>
        <ul className="flex flex-col gap-1.5">
          {adm.aEnviar.map((p) => (
            <LinhaPasta key={p.caminho} rotulo="A enviar" p={p} />
          ))}
          {adm.publicados && <LinhaPasta rotulo="Publicados" p={adm.publicados} />}
          {adm.protocolos && <LinhaPasta rotulo="Protocolos" p={adm.protocolos} />}
          {adm.pacote && <LinhaCaminho rotulo="Pacote" caminho={adm.pacote.pasta} />}
        </ul>
      </div>

      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs">
        {adm.monday && (
          <>
            <dt className="text-muted-foreground">Board EXT</dt>
            <dd className="truncate">
              {adm.monday.board ?? adm.monday.boardId} · “{adm.monday.grupo}”
              {!adm.monday.grupoExiste && !adm.monday.erro && <span className="text-aviso"> (grupo não existe)</span>}
            </dd>
          </>
        )}
        {adm.interno?.atualizadoEm && (
          <>
            <dt className="text-muted-foreground">Quadro interno</dt>
            <dd>
              {adm.interno.itens} itens · {adm.interno.comProtocolo} com protocolo · {adm.interno.comRelatorio} com relatório
            </dd>
          </>
        )}
        {adm.conferencia && (
          <>
            <dt className="text-muted-foreground">CVM × Monday</dt>
            <dd className={cn(adm.conferencia.estado === "erro" && "text-erro")}>
              {adm.conferencia.estado === "carregando"
                ? "conferindo…"
                : adm.conferencia.estado === "erro"
                  ? `falha: ${adm.conferencia.erro}`
                  : `${adm.conferencia.conferidos} fundos conferidos${adm.conferencia.regra ? ` · ${adm.conferencia.regra}` : ""}`}
            </dd>
          </>
        )}
        {adm.email && (
          <>
            <dt className="text-muted-foreground">E-mail para</dt>
            <dd className="break-all">{adm.email.para.join(", ") || "—"}</dd>
          </>
        )}
      </dl>

      <div className="grid grid-cols-1 gap-2">
        <h4 className="text-xs text-muted-foreground">Últimas execuções</h4>
        <ul className="flex flex-col gap-2">
          {adm.ultimas.slice(0, 4).map((j) => (
            <li key={j.id}>
              <Link href={`/execucoes/${j.id}`} className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 text-xs">
                <span className="truncate text-muted-foreground group-hover:text-foreground">
                  {TIPO_ROTULO[j.tipo as TipoExecucao] ?? j.tipo} · {rotuloModo(j.modo)} · {formatarQuando(j.inicio)}
                </span>
                <StatusJobBadge status={j.status} />
                <span className="col-span-2 truncate text-[11px] text-muted-foreground/80">{resumoContagem(j.contagem) || j.erro || "—"}</span>
              </Link>
            </li>
          ))}
          {!adm.ultimas.length && <li className="text-xs text-muted-foreground">Nenhuma execução ainda.</li>}
        </ul>
      </div>

      <div className="grid grid-cols-1 gap-2">
        <h4 className="text-xs text-muted-foreground">Testar sem entregar nada</h4>
        <div className="flex flex-wrap gap-1.5">
          {adm.canais.map((t) => (
            <Button key={t} size="xs" variant="outline" disabled={!disponivel(t)} onClick={() => onSimular(t)} title={disponivel(t) ? undefined : "Só no app do computador, por enquanto"}>
              Simular {TIPO_ROTULO[t]}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {adm.canais.map((t) => (
            <Button key={t} size="xs" variant="ghost" className="text-muted-foreground" disabled={!disponivel(t)} onClick={() => onExecutar({ canal: t, modo: "simular" })}>
              {TIPO_ROTULO[t]} com opções…
            </Button>
          ))}
        </div>
      </div>
    </div>
  )
}

const cnpjFormatado = (c: string) => c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5")

/** "16/11" a partir de uma data ISO. */
const dataCurta = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "America/Sao_Paulo" })

/** Caminhos do Drive no jeito do Windows (o app publicado roda em Linux e devolve "G:/..."). */
const caminhoWindows = (c: string) => (/^[a-z]:\//i.test(c) ? c.replace(/\//g, "\\") : c)

/** Só os dois últimos trechos do caminho ("ID › 0.Publicados"), com "\" ou "/". */
const caminhoCurto = (c: string) => c.split(/[\\/]/).filter(Boolean).slice(-2).join(" › ")

function copiar(texto: string, aviso = "Caminho copiado") {
  navigator.clipboard
    .writeText(caminhoWindows(texto))
    .then(() => toast.success(aviso))
    .catch(() => toast.error("Não foi possível copiar"))
}

function LinhaPasta({ rotulo, p }: { rotulo: string; p: PastaInfo }) {
  return (
    <li className="group flex min-w-0 items-center gap-2 text-xs" title={caminhoWindows(p.caminho)}>
      <FolderIcon className={cn("size-3.5 shrink-0", p.existe ? "text-muted-foreground" : "text-muted-foreground/40")} aria-hidden />
      <span className="w-20 shrink-0 text-muted-foreground">{rotulo}</span>
      <span className={cn("min-w-0 flex-1 truncate", !p.existe && "text-muted-foreground/60")}>{caminhoCurto(p.caminho)}</span>
      <span className="font-mono tabular-nums">{p.existe ? p.pdfs : "—"}</span>
      <button type="button" onClick={() => copiar(p.caminho)} className="opacity-40 transition-opacity group-hover:opacity-100 focus:opacity-100" title="Copiar caminho">
        <CopyIcon className="size-3.5 text-muted-foreground" aria-hidden />
        <span className="sr-only">Copiar caminho de {rotulo}</span>
      </button>
    </li>
  )
}

function LinhaCaminho({ rotulo, caminho }: { rotulo: string; caminho: string }) {
  return (
    <li className="group flex min-w-0 items-center gap-2 text-xs" title={caminhoWindows(caminho)}>
      <PackageIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="w-20 shrink-0 text-muted-foreground">{rotulo}</span>
      <span className="min-w-0 flex-1 truncate">{caminhoCurto(caminho)}</span>
      <button type="button" onClick={() => copiar(caminho)} className="opacity-40 transition-opacity group-hover:opacity-100 focus:opacity-100" title="Copiar caminho">
        <CopyIcon className="size-3.5 text-muted-foreground" aria-hidden />
        <span className="sr-only">Copiar caminho do pacote</span>
      </button>
    </li>
  )
}

/* ── genéricos ─────────────────────────────────────────────────────── */

const TOM_AVISO = {
  erro: "border-erro/30 bg-erro/5 text-erro",
  aviso: "border-aviso/30 bg-aviso/5 text-aviso",
  info: "border-info/30 bg-info/5 text-info",
}

function Aviso({ tom, children }: { tom: keyof typeof TOM_AVISO; children: React.ReactNode }) {
  return <div className={cn("rounded-lg border px-4 py-3 text-sm", TOM_AVISO[tom])}>{children}</div>
}

function Esqueleto() {
  return (
    <div className="grid gap-2.5">
      {Array.from({ length: 5 }).map((_, i) => (
        <div key={i} className="cartao h-16 animate-pulse rounded-xl border border-border" />
      ))}
    </div>
  )
}
