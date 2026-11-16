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
  CircleDotIcon,
  CopyIcon,
  FileCheckIcon,
  FolderIcon,
  Loader2Icon,
  LockIcon,
  MinusIcon,
  MoreHorizontalIcon,
  PackageIcon,
  RefreshCwIcon,
  SendIcon,
  ShieldAlertIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import type { AdmPainel, Painel, PastaInfo, TipoExecucao } from "@/lib/servico"
import type { DivergenciaPainel } from "@/lib/conferencia"
import { ExecutarDialog, type AlvoExecucao } from "./executar-dialog"
import { usePainel } from "./nuvem/use-painel"
import { useTema } from "./tema/use-tema"
import { CamadasAdm, MarcaAdm, estiloCartaoAdm } from "./tema/personalizar"
import { CartaoDrive, PilulaDrive } from "./nuvem/cartao-drive"
import { TIPOS_NUVEM, iniciarExecucaoNuvem } from "./nuvem/runner"
import { StatusJobBadge } from "./status-badge"
import { TIPO_ROTULO, dataCurtaFnet, formatarQuando, haQuanto, resumoContagem, rotuloModo } from "./rotulos"
import { divergentes, etapasDe, grupoDe, indicadores, jobRodando, proximaAcao, type Etapa, type EstadoEtapa } from "./etapas"

/* ───────────────────────────────────────────────────────────────────── */

export function PainelCliente() {
  const router = useRouter()
  const [alvo, setAlvo] = React.useState<AlvoExecucao | null>(null)
  // sempre ao vivo (o servidor responde do cache e confere em segundo plano); publicado, o navegador lê o Drive
  const { dados: painel, erro, carregando, recarregar, drive } = usePainel()
  const tema = useTema()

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

  const grupos = React.useMemo(() => {
    const g = { atencao: [] as AdmPainel[], emDia: [] as AdmPainel[], parado: [] as AdmPainel[] }
    if (painel) for (const a of painel.administradoras) g[grupoDe(a, painel)].push(a)
    return g
  }, [painel])

  return (
    <div className="grid gap-8">
      <header className="grid gap-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="mb-2 text-xs tracking-[0.12em] text-muted-foreground uppercase">
              Informe Trimestral · ref {painel?.trimestre.dataReferencia ?? "—"} · {painel?.trimestre.rotulo ?? ""}
            </p>
            <h1 className="text-4xl font-medium tracking-tight">
              Painel <span className="font-serif font-normal italic text-muted-foreground">de entrega</span>
            </h1>
          </div>
          <div className="flex items-center gap-3">
            {painel && (
              <span className="flex items-center gap-2 text-xs text-muted-foreground" title="Atualiza sozinho a cada 10 s">
                <span className="size-1.5 animate-pulse rounded-full bg-ok" aria-hidden />
                ao vivo · {new Date(painel.geradoEm).toLocaleTimeString("pt-BR")}
              </span>
            )}
            <Button variant="outline" size="sm" onClick={() => recarregar("?forcar=1")} disabled={carregando}>
              <RefreshCwIcon className={cn(carregando && "animate-spin")} />
              Atualizar agora
            </Button>
          </div>
        </div>
        {painel && <Conexoes painel={painel} drive={painel.nuvem ? <PilulaDrive estado={drive} raiz={painel.trimestre.pastaBase} onMudou={() => recarregar()} /> : null} />}
      </header>

      {erro && <Aviso tom="erro">Não foi possível carregar o painel: {erro}</Aviso>}
      {painel?.nuvem && drive.tipo !== "conectado" && <CartaoDrive estado={drive} raiz={painel.trimestre.pastaBase} onConectou={() => recarregar()} />}
      {painel?.nuvem && drive.tipo === "conectado" && !painel.trimestre.baseExiste && (
        <Aviso tom="aviso">A pasta conectada não parece ser a do trimestre ({painel.trimestre.rotulo}). Troque a pasta no indicador “Drive” acima.</Aviso>
      )}
      {painel && !painel.nuvem && !painel.trimestre.baseExiste && (
        <Aviso tom="aviso">
          A pasta do trimestre não foi encontrada: <span className="font-mono">{painel.trimestre.pastaBase}</span>. O Google Drive está conectado?
        </Aviso>
      )}
      {!painel && !erro && <Esqueleto />}

      {painel && (
        <>
          <Indicadores painel={painel} />

          {painel.emAndamento.length > 0 && (
            <section className="grid gap-2" aria-label="Execuções em andamento">
              {painel.emAndamento.map((j) => (
                <Link
                  key={j.id}
                  href={`/execucoes/${j.id}`}
                  className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-info/25 bg-info/5 px-4 py-3 transition-colors hover:bg-info/10"
                >
                  <Loader2Icon className="size-4 animate-spin text-info" aria-hidden />
                  <span className="text-sm">
                    {TIPO_ROTULO[j.tipo as TipoExecucao] ?? j.tipo} · <MarcaAdm cor={tema.adms[j.administradora]} className="inline-block" /> {j.administradora} ·{" "}
                    {rotuloModo(j.modo)}
                  </span>
                  <Progress value={j.total ? (j.processados / j.total) * 100 : null} className="ml-auto w-40" />
                  <span className="w-16 text-right font-mono text-xs text-muted-foreground">
                    {j.processados}/{j.total || "?"}
                  </span>
                </Link>
              ))}
            </section>
          )}

          <Secao titulo="Precisa de você" contagem={grupos.atencao.length} vazio="Nada pendente agora.">
            {grupos.atencao.map((a) => (
              <LinhaAdm key={a.id} adm={a} painel={painel} onSimular={(t) => simular(a, t)} onExecutar={(t, m) => setAlvo({ adm: a, tipo: t, modoInicial: m })} />
            ))}
          </Secao>

          {grupos.emDia.length > 0 && (
            <Secao titulo="Em dia" contagem={grupos.emDia.length}>
              {grupos.emDia.map((a) => (
                <LinhaAdm key={a.id} adm={a} painel={painel} onSimular={(t) => simular(a, t)} onExecutar={(t, m) => setAlvo({ adm: a, tipo: t, modoInicial: m })} />
              ))}
            </Secao>
          )}

          {grupos.parado.length > 0 && (
            <details className="group rounded-xl border border-dashed border-border">
              <summary className="flex cursor-pointer items-center gap-3 px-4 py-3 text-sm text-muted-foreground marker:content-none">
                <ChevronDownIcon className="size-4 transition-transform group-open:rotate-180" aria-hidden />
                Sem relatórios neste trimestre
                <span className="truncate text-xs">{grupos.parado.map((a) => a.nome).join(" · ")}</span>
              </summary>
              <div className="grid gap-3 px-3 pb-3">
                {grupos.parado.map((a) => (
                  <LinhaAdm key={a.id} adm={a} painel={painel} onSimular={(t) => simular(a, t)} onExecutar={(t, m) => setAlvo({ adm: a, tipo: t, modoInicial: m })} />
                ))}
              </div>
            </details>
          )}
        </>
      )}

      <ExecutarDialog alvo={alvo} painel={painel} onClose={() => setAlvo(null)} />
    </div>
  )
}

/* ── topo ──────────────────────────────────────────────────────────── */

function Conexoes({ painel, drive }: { painel: Painel; drive: React.ReactNode }) {
  const fnet = painel.administradoras.filter((a) => a.credencial !== null)
  const credOk = fnet.filter((a) => a.credencial).length
  const ext = painel.administradoras.filter((a) => a.monday)
  const comGrupo = ext.filter((a) => a.monday?.grupoExiste).length
  const interno = painel.administradoras.find((a) => a.interno)?.interno
  const pilulas = [
    { nome: "Fundos.NET", ok: credOk === fnet.length, texto: `${credOk}/${fnet.length} contas` },
    { nome: "Boards EXT", ok: painel.monday.token, texto: painel.monday.token ? `${comGrupo}/${ext.length} com “${painel.trimestre.grupoMonday}”` : "sem token" },
    { nome: "Quadro interno", ok: !!interno && !interno.erro, texto: interno?.erro ? "falha" : interno?.atualizadoEm ? `lido ${haQuanto(interno.atualizadoEm, painel.geradoEm)}` : "lendo…" },
    {
      nome: "Cadastro CVM",
      ok: !!painel.cvm?.baixadoEm && !painel.cvm.copiaAntiga,
      texto: painel.cvm?.baixadoEm
        ? `de ${dataCurta(painel.cvm.publicadoEm ?? painel.cvm.baixadoEm)}${painel.cvm.copiaAntiga ? " (CVM fora do ar)" : ""}`
        : painel.cvm?.erro
          ? "falha ao baixar"
          : "baixando…",
      titulo: painel.cvm?.erro ?? "Cadastro de fundos da CVM (dados abertos) usado na conferência CVM × Monday",
    },
    { nome: "E-mail", ok: painel.email.senha, texto: painel.email.senha ? painel.email.remetente : "aguardando senha" },
  ]
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Conexões">
      {drive}
      {pilulas.map((p) => (
        <li key={p.nome} className="flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-xs" title={"titulo" in p ? p.titulo : undefined}>
          {p.ok ? <CheckIcon className="size-3.5 text-ok" aria-hidden /> : <TriangleAlertIcon className="size-3.5 text-aviso" aria-hidden />}
          <span className="font-medium">{p.nome}</span>
          <span className="text-muted-foreground">{p.texto}</span>
        </li>
      ))}
    </ul>
  )
}

function Indicadores({ painel }: { painel: Painel }) {
  const k = indicadores(painel)
  const quem = (l: string[]) => (l.length ? l.join(", ") : "")
  const tiles = [
    { rotulo: "A enviar à CVM", valor: k.aEnviar.valor, sub: quem(k.aEnviar.onde) || "nada pendente", alerta: k.aEnviar.valor > 0, icone: SendIcon },
    { rotulo: "Protocolos a organizar", valor: k.protFaltando.valor, sub: quem(k.protFaltando.onde) || "todos salvos", alerta: k.protFaltando.valor > 0, icone: FileCheckIcon },
    { rotulo: "Pendências de arquivo", valor: k.pendencias.valor, sub: quem(k.pendencias.onde) || "nenhuma", alerta: k.pendencias.valor > 0, icone: TriangleAlertIcon },
    {
      rotulo: "Pacotes prontos para gerar",
      valor: k.pacotes.prontos,
      sub: `${k.pacotes.gerados} de ${k.pacotes.total} já anexados`,
      alerta: false,
      icone: PackageIcon,
    },
  ]
  return (
    <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Resumo">
      {tiles.map((t) => (
        <div key={t.rotulo} className="cartao min-w-0 rounded-xl border border-border px-3 py-3 sm:px-4 sm:py-3.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            {t.rotulo}
            <t.icone className={cn("size-4", t.alerta ? "text-aviso" : "text-muted-foreground/60")} aria-hidden />
          </div>
          <div className={cn("mt-2 text-3xl leading-none font-semibold tabular-nums", !t.valor && "text-muted-foreground/60")}>{t.valor}</div>
          <p className="mt-2 flex items-center gap-1.5 truncate text-xs text-muted-foreground" title={t.sub}>
            {!t.alerta && t.rotulo !== "Pacotes prontos para gerar" && <CheckCircle2Icon className="size-3.5 shrink-0 text-ok" aria-hidden />}
            {t.sub}
          </p>
        </div>
      ))}
    </section>
  )
}

/* ── linha de administradora ───────────────────────────────────────── */

function LinhaAdm({
  adm,
  painel,
  onSimular,
  onExecutar,
}: {
  adm: AdmPainel
  painel: Painel
  onSimular: (t: TipoExecucao) => void
  onExecutar: (t: TipoExecucao, modoInicial?: string) => void
}) {
  const [aberto, setAberto] = React.useState(false)
  const cor = useTema().adms[adm.id]
  const etapas = etapasDe(adm, painel)
  const acao = proximaAcao(adm, painel)
  const pend = adm.pacote?.pendencias.length ?? 0
  const div = divergentes(adm).length
  const detalhesId = `detalhes-${adm.id}`
  // o que segura o pacote, sem repetir o que a faixa já diz (a enviar, divergências, conferindo)
  const bloqueios = (adm.pacote?.bloqueios ?? []).filter((b) => !/a enviar|CVM × Monday/.test(b))

  return (
    // relative + isolate: a cor da administradora (faixa/fundo) fica em camadas atrás do conteúdo
    <article className="cartao relative isolate overflow-hidden rounded-xl border border-border" style={cor ? estiloCartaoAdm(cor) : undefined}>
      {cor && <CamadasAdm cor={cor} />}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 pt-4">
        {/* min-w-48: em tela estreita o nome fica inteiro e as ações descem para a linha de baixo */}
        <div className="min-w-48 flex-1">
          <h3 className="flex items-center gap-2 truncate text-base font-medium">
            <MarcaAdm cor={cor} />
            {adm.nome}
          </h3>
          <p className="truncate text-xs text-muted-foreground">{adm.canais.map((c) => TIPO_ROTULO[c]).join(" · ")}</p>
        </div>
        <div className="flex items-center gap-1.5">
          <BotaoAcao acao={acao} onExecutar={onExecutar} onPendencias={() => setAberto(true)} />
          <MenuAcoes adm={adm} nuvem={painel.nuvem} onSimular={onSimular} onExecutar={onExecutar} />
          <Button
            variant="ghost"
            size="icon"
            aria-expanded={aberto}
            aria-controls={detalhesId}
            onClick={() => setAberto((v) => !v)}
            title={aberto ? "Esconder detalhes" : "Ver detalhes"}
          >
            <ChevronDownIcon className={cn("transition-transform", aberto && "rotate-180")} />
            <span className="sr-only">Detalhes</span>
          </Button>
        </div>
      </div>

      <div className="px-4 pt-4 pb-4">
        <TrilhaEtapas etapas={etapas} />
      </div>

      {div > 0 && !aberto && (
        <button
          type="button"
          onClick={() => setAberto(true)}
          className="flex w-full items-center gap-2 border-t border-erro/20 bg-erro/5 px-4 py-2 text-left text-xs text-erro hover:bg-erro/10"
        >
          <ShieldAlertIcon className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">
            {div} fundo{div > 1 ? "s" : ""} com divergência CVM × Monday — não {div > 1 ? "serão publicados" : "será publicado"}
            <span className="text-erro/80"> ({divergentes(adm).slice(0, 3).map((d) => d.fundo).join(", ")}{div > 3 ? "…" : ""})</span>
          </span>
          <span className="ml-auto shrink-0 underline-offset-2 hover:underline">ver motivos</span>
        </button>
      )}
      {pend > 0 && !aberto && (
        <button
          type="button"
          onClick={() => setAberto(true)}
          className="flex w-full items-center gap-2 border-t border-aviso/20 bg-aviso/5 px-4 py-2 text-left text-xs text-aviso hover:bg-aviso/10"
        >
          <TriangleAlertIcon className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">{bloqueios.join(" · ") || `${pend} pendência(s)`}</span>
          <span className="ml-auto shrink-0 underline-offset-2 hover:underline">ver arquivos</span>
        </button>
      )}

      {aberto && <Detalhes id={detalhesId} adm={adm} painel={painel} />}
    </article>
  )
}

const ESTADO: Record<EstadoEtapa, { icone: React.ElementType; cor: string; anel: string; rotulo: string }> = {
  feito: { icone: CheckIcon, cor: "text-ok", anel: "border-ok/40 bg-ok/10", rotulo: "concluído" },
  acao: { icone: CircleDotIcon, cor: "text-info", anel: "border-info/50 bg-info/10", rotulo: "ação necessária" },
  aviso: { icone: TriangleAlertIcon, cor: "text-aviso", anel: "border-aviso/40 bg-aviso/10", rotulo: "atenção" },
  bloqueado: { icone: LockIcon, cor: "text-muted-foreground", anel: "border-border bg-muted/40", rotulo: "bloqueado" },
  erro: { icone: XIcon, cor: "text-erro", anel: "border-erro/40 bg-erro/10", rotulo: "erro" },
  vazio: { icone: MinusIcon, cor: "text-muted-foreground/50", anel: "border-border/60", rotulo: "sem itens" },
  rodando: { icone: Loader2Icon, cor: "text-info", anel: "border-info/50 bg-info/10", rotulo: "em andamento" },
  carregando: { icone: Loader2Icon, cor: "text-muted-foreground", anel: "border-border", rotulo: "carregando" },
}

/** Etapas lado a lado: ícone + trilho até a próxima etapa, texto embaixo (cabe sem cortar). */
function TrilhaEtapas({ etapas }: { etapas: Etapa[] }) {
  return (
    <ol className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-[repeat(var(--n),minmax(0,1fr))] sm:gap-x-0" style={{ "--n": etapas.length } as React.CSSProperties} aria-label="Etapas">
      {etapas.map((e, i) => {
        const s = ESTADO[e.estado]
        const Icone = s.icone
        const ultima = i === etapas.length - 1
        return (
          <li key={e.id} className="min-w-0">
            <div className="flex items-center">
              <span className={cn("grid size-7 shrink-0 place-items-center rounded-full border", s.anel)} title={s.rotulo}>
                <Icone className={cn("size-3.5", s.cor, (e.estado === "rodando" || e.estado === "carregando") && "animate-spin")} aria-hidden />
              </span>
              {!ultima && <span aria-hidden className={cn("mx-2 hidden h-px flex-1 sm:block", e.estado === "feito" ? "bg-ok/40" : "bg-border")} />}
            </div>
            <div className="mt-2 pr-4">
              <span className="block text-xs font-medium">{e.titulo}</span>
              <span className="line-clamp-2 block text-[11px] leading-snug text-muted-foreground" title={e.resumo}>
                <span className="sr-only">{s.rotulo}: </span>
                {e.resumo}
              </span>
              {e.medidor && e.medidor.total > 0 && <Medidor {...e.medidor} feito={e.estado === "feito"} />}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

/** Medidor fino: trilha num tom mais claro da mesma cor do preenchimento. */
function Medidor({ valor, total, feito }: { valor: number; total: number; feito: boolean }) {
  const pct = Math.max(0, Math.min(100, Math.round((valor / total) * 100)))
  return (
    <span className={cn("mt-1.5 block h-1 w-full max-w-28 overflow-hidden rounded-full", feito ? "bg-ok/15" : "bg-info/15")} role="meter" aria-valuenow={valor} aria-valuemin={0} aria-valuemax={total}>
      <span className={cn("block h-full rounded-full", feito ? "bg-ok" : "bg-info")} style={{ width: `${pct}%` }} />
    </span>
  )
}

function BotaoAcao({
  acao,
  onExecutar,
  onPendencias,
}: {
  acao: ReturnType<typeof proximaAcao>
  onExecutar: (t: TipoExecucao, modoInicial?: string) => void
  onPendencias: () => void
}) {
  const largura = "min-w-44 justify-center"
  switch (acao.tipo) {
    case "executar":
      return (
        <Button size="sm" className={largura} onClick={() => onExecutar(acao.canal, acao.modo)}>
          {acao.rotulo}
          <ArrowRightIcon />
        </Button>
      )
    case "pendencias":
      return (
        <Button size="sm" variant="outline" className={cn(largura, "border-aviso/40 text-aviso hover:bg-aviso/10 hover:text-aviso")} onClick={onPendencias}>
          <TriangleAlertIcon />
          {acao.rotulo}
        </Button>
      )
    case "manual":
      return (
        <span className={cn("inline-flex h-7 items-center gap-1.5 rounded-md border border-aviso/30 px-2.5 text-xs text-aviso", largura)} title={acao.ajuda}>
          <LockIcon className="size-3.5" aria-hidden />
          {acao.rotulo}
          <span className="sr-only">: {acao.ajuda}</span>
        </span>
      )
    case "ver":
      return (
        <Link href={acao.href} className={cn(buttonVariants({ size: "sm", variant: "outline" }), largura, "border-info/40 text-info")}>
          <Loader2Icon className="animate-spin" />
          {acao.rotulo}
        </Link>
      )
    default:
      return (
        <span className={cn("inline-flex h-7 items-center gap-1.5 px-2 text-xs text-muted-foreground", largura)}>
          {acao.rotulo === "Em dia" ? <CheckCircle2Icon className="size-3.5 text-ok" aria-hidden /> : <MinusIcon className="size-3.5" aria-hidden />}
          {acao.rotulo}
        </span>
      )
  }
}

function MenuAcoes({
  adm,
  nuvem,
  onSimular,
  onExecutar,
}: {
  adm: AdmPainel
  nuvem: boolean
  onSimular: (t: TipoExecucao) => void
  onExecutar: (t: TipoExecucao, modoInicial?: string) => void
}) {
  // pacote travado só por divergência CVM × Monday ainda abre: dá para liberar o fundo na execução
  const travado = (t: TipoExecucao) => t === "pacote" && !adm.pacote?.liberado && (adm.pacote?.bloqueios ?? []).some((b) => !/divergência CVM × Monday/.test(b))
  // publicado: e-mail e Monday por fundo ainda só no app do computador
  const soNoComputador = (t: TipoExecucao) => nuvem && !(TIPOS_NUVEM as readonly string[]).includes(t)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon" title="Mais ações" />}>
        <MoreHorizontalIcon />
        <span className="sr-only">Mais ações de {adm.nome}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        {adm.canais.map((t, i) => (
          <React.Fragment key={t}>
            {i > 0 && <DropdownMenuSeparator />}
            <DropdownMenuGroup>
              <DropdownMenuLabel>{TIPO_ROTULO[t]}</DropdownMenuLabel>
              {soNoComputador(t) ? (
                <DropdownMenuItem disabled>Só no app do computador, por enquanto</DropdownMenuItem>
              ) : (
                <>
                  <DropdownMenuItem onClick={() => onSimular(t)}>Simular (não entrega nada)</DropdownMenuItem>
                  {t === "fundosnet" && <DropdownMenuItem onClick={() => onExecutar(t, "organizar")}>Organizar entregues e protocolos</DropdownMenuItem>}
                  <DropdownMenuItem onClick={() => onExecutar(t)} disabled={travado(t)}>
                    {travado(t) ? "Gerar pacote (bloqueado)" : "Executar…"}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuGroup>
          </React.Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/* ── detalhes ──────────────────────────────────────────────────────── */

function Detalhes({ id, adm, painel }: { id: string; adm: AdmPainel; painel: Painel }) {
  const pend = adm.pacote?.pendencias ?? []
  const entregues = adm.fnet?.entregues ?? []
  const faltando = adm.coberturaProtocolos?.faltando ?? []
  const div = divergentes(adm)
  const rodando = jobRodando(adm, painel)
  return (
    <div id={id} className="grid gap-6 border-t border-border px-4 py-4 md:grid-cols-3">
      <Coluna titulo="Pastas">
        <ul className="flex flex-col gap-1.5">
          {adm.aEnviar.map((p) => (
            <LinhaPasta key={p.caminho} rotulo="A enviar" p={p} />
          ))}
          {adm.publicados && <LinhaPasta rotulo="Publicados" p={adm.publicados} />}
          {adm.protocolos && <LinhaPasta rotulo="Protocolos" p={adm.protocolos} />}
          {adm.pacote && <LinhaCaminho rotulo="Pacote" caminho={adm.pacote.pasta} />}
        </ul>
        {adm.fnet && adm.totalAEnviar > 0 && (
          <p className="text-[11px] text-muted-foreground">
            Fundos.NET {adm.fnet.verificando ? "conferindo agora…" : adm.fnet.verificadoEm ? `conferido ${haQuanto(adm.fnet.verificadoEm, painel.geradoEm)}` : "aguardando conferência…"}
          </p>
        )}
      </Coluna>

      <Coluna titulo={pend.length + entregues.length + faltando.length + div.length ? "O que resolver" : "Pendências"}>
        {div.length > 0 && (
          <Lista titulo={`${div.length} fundo(s) com divergência CVM × Monday — não ${div.length > 1 ? "serão publicados" : "será publicado"}`} tom="erro">
            {div.map((d) => (
              <ItemDivergencia key={`${d.pasta}/${d.arquivo}`} d={d} />
            ))}
          </Lista>
        )}
        {!pend.length && !entregues.length && !faltando.length && !div.length && (
          <p className="flex items-center gap-1.5 text-xs text-ok">
            <CheckCircle2Icon className="size-3.5" aria-hidden /> Nenhuma pendência de arquivo
          </p>
        )}
        {entregues.length > 0 && (
          <Lista titulo={`${entregues.length} já entregue(s) — PDF ainda na pasta`} tom="info">
            {entregues.map((e) => (
              <li key={e.arquivo} className="flex gap-2">
                <span className="truncate">{e.fundo}</span>
                <span className="ml-auto shrink-0 font-mono">{dataCurtaFnet(e.dataEntrega)}</span>
              </li>
            ))}
          </Lista>
        )}
        {faltando.length > 0 && (
          <Lista titulo={`${faltando.length} publicado(s) sem protocolo`} tom="aviso">
            {faltando.map((f) => (
              <li key={f} className="truncate">
                {f}
              </li>
            ))}
          </Lista>
        )}
        {pend.length > 0 && (
          <Lista titulo={`${pend.length} arquivo(s) bloqueando o pacote`} tom="aviso">
            {pend.map((p, i) => (
              <li key={`${p.arquivo}-${i}`} className="grid gap-0.5 border-b border-border/50 pb-1.5 last:border-0">
                <span className="truncate font-mono text-[10.5px] text-foreground/90" title={p.arquivo}>
                  {p.arquivo}
                </span>
                <span>{p.detalhe}</span>
              </li>
            ))}
          </Lista>
        )}
      </Coluna>

      <Coluna titulo="Monday e histórico">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
          {adm.monday && (
            <>
              <dt className="text-muted-foreground">Board EXT</dt>
              <dd className="truncate">
                {adm.monday.board ?? adm.monday.boardId} · “{adm.monday.grupo}”
                {!adm.monday.grupoExiste && !adm.monday.erro && <span className="text-aviso"> (grupo não existe)</span>}
              </dd>
              <dt className="text-muted-foreground">Zips no EXT</dt>
              <dd className="truncate">
                {[...(adm.monday.pacotes?.relatorios ?? []), ...(adm.monday.pacotes?.protocolos ?? [])].join(", ") || "nenhum ainda"}
              </dd>
            </>
          )}
          {adm.interno && (
            <>
              <dt className="text-muted-foreground">Quadro interno</dt>
              <dd className={cn(adm.interno.erro && !adm.interno.atualizadoEm && "text-erro")}>
                {adm.interno.atualizadoEm
                  ? `${adm.interno.itens} itens · ${adm.interno.comProtocolo} com protocolo · ${adm.interno.comRelatorio} com relatório`
                  : adm.interno.erro
                    ? `falha ao ler: ${adm.interno.erro}`
                    : "lendo o quadro…"}
              </dd>
            </>
          )}
          {adm.conferencia && (
            <>
              <dt className="text-muted-foreground">CVM × Monday</dt>
              <dd className={cn(adm.conferencia.estado === "erro" && "text-erro", adm.conferencia.estado === "divergente" && "text-erro")} title={adm.conferencia.regra ?? undefined}>
                {adm.conferencia.estado === "carregando"
                  ? "conferindo…"
                  : adm.conferencia.estado === "erro"
                    ? `falha: ${adm.conferencia.erro}`
                    : `${adm.conferencia.conferidos} fundo(s) conferido(s) · ${adm.conferencia.divergentes.length ? `${adm.conferencia.divergentes.length} divergente(s)` : "tudo confere"}`}
                {adm.conferencia.regra && <span className="block truncate text-[11px] text-muted-foreground">{adm.conferencia.regra} na CVM</span>}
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
        <ul className="flex flex-col gap-1.5 border-t border-border pt-3">
          {rodando && (
            <li>
              <Link href={`/execucoes/${rodando.id}`} className="text-xs text-info hover:underline">
                Execução em andamento — acompanhar
              </Link>
            </li>
          )}
          {adm.ultimas.slice(0, 4).map((j) => (
            <li key={j.id}>
              <Link href={`/execucoes/${j.id}`} className="group grid grid-cols-[1fr_auto] items-center gap-x-2 text-xs">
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
      </Coluna>
    </div>
  )
}

function Coluna({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <h4 className="text-[10.5px] font-medium tracking-[0.12em] text-muted-foreground uppercase">{titulo}</h4>
      {children}
    </section>
  )
}

function Lista({ titulo, tom, children }: { titulo: string; tom: "aviso" | "info" | "erro"; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <p className={cn("text-xs", tom === "aviso" ? "text-aviso" : tom === "erro" ? "text-erro" : "text-info")}>{titulo}</p>
      <ul className="flex max-h-56 flex-col gap-1.5 overflow-auto pr-1 text-[11px] text-muted-foreground">{children}</ul>
    </div>
  )
}

/** Um fundo que a conferência CVM × Monday segurou: o quê, onde está e por quê. */
function ItemDivergencia({ d }: { d: DivergenciaPainel }) {
  return (
    <li className="grid gap-0.5 border-b border-border/50 pb-1.5 last:border-0">
      <span className="flex min-w-0 items-baseline gap-2">
        <span className="truncate font-medium text-foreground/90">{d.fundo}</span>
        <button
          type="button"
          onClick={() => copiar(cnpjFormatado(d.cnpj), "CNPJ copiado")}
          className="ml-auto shrink-0 font-mono text-[10.5px] hover:text-foreground"
          title="Copiar CNPJ"
        >
          {cnpjFormatado(d.cnpj)}
        </button>
      </span>
      <span className="truncate font-mono text-[10.5px]" title={`${d.pasta}/${d.arquivo}`}>
        {d.onde === "publicados" ? "já publicado · " : d.onde === "nix" ? "NIX · " : ""}
        {d.pasta}/{d.arquivo}
      </span>
      {d.motivos.map((m) => (
        <span key={m} className="text-erro/90">
          {m}
        </span>
      ))}
      {d.avisos.map((m) => (
        <span key={m}>⚠ {m}</span>
      ))}
    </li>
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
      <button type="button" onClick={() => copiar(p.caminho)} className="opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100" title="Copiar caminho">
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
      <button type="button" onClick={() => copiar(caminho)} className="opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100" title="Copiar caminho">
        <CopyIcon className="size-3.5 text-muted-foreground" aria-hidden />
        <span className="sr-only">Copiar caminho do pacote</span>
      </button>
    </li>
  )
}

/* ── genéricos ─────────────────────────────────────────────────────── */

function Secao({ titulo, contagem, vazio, children }: { titulo: string; contagem: number; vazio?: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-3">
      <h2 className="flex items-center gap-2 text-xs font-medium tracking-[0.12em] text-muted-foreground uppercase">
        {titulo}
        <span className="rounded-full bg-muted px-1.5 py-px font-mono text-[10px] tracking-normal">{contagem}</span>
      </h2>
      {contagem ? children : vazio && <p className="text-sm text-muted-foreground">{vazio}</p>}
    </section>
  )
}

const TOM_AVISO = {
  erro: "border-erro/30 bg-erro/5 text-erro",
  aviso: "border-aviso/30 bg-aviso/5 text-aviso",
  info: "border-info/30 bg-info/5 text-info",
}

function Aviso({ tom, children }: { tom: keyof typeof TOM_AVISO; children: React.ReactNode }) {
  return (
    <div className={cn("rounded-lg border px-4 py-3 text-sm", TOM_AVISO[tom])}>
      {children}
    </div>
  )
}

function Esqueleto() {
  return (
    <div className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-24 animate-pulse rounded-xl border border-border cartao" />
        ))}
      </div>
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="h-20 animate-pulse rounded-xl border border-border cartao" />
      ))}
    </div>
  )
}
