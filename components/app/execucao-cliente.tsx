"use client"

import * as React from "react"
import Link from "next/link"
import { toast } from "sonner"
import { ArrowLeftIcon, CheckCircle2Icon, DownloadIcon, SearchIcon, SquareIcon, TriangleAlertIcon } from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Progress } from "@/components/ui/progress"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { cn } from "@/lib/utils"
import type { JobResumo, ResultadoItem, StatusItem } from "@/lib/jobs"
import type { TipoExecucao } from "@/lib/servico"
import { StatusItemBadge, StatusJobBadge, TomBadge } from "./status-badge"
import { useDadosAoVivo } from "./use-dados"
import { useTema } from "./tema/use-tema"
import { MarcaAdm } from "./tema/personalizar"
import { cancelarNuvem, ehExecucaoNuvem, execucaoNuvem, ouvirExecucoes, versaoExecucoes } from "./nuvem/runner"
import { ORDEM_STATUS, STATUS_ITEM, TIPO_ROTULO, TOM_CLASSES, duracao, ehEnvioReal, formatarCnpj, formatarQuando, rotuloModo } from "./rotulos"

type Detalhe = {
  resumo: JobResumo
  itens: ResultadoItem[]
  logs: { quando: string; msg: string }[]
  arquivos: { csv: boolean; semPdf: boolean }
}

export function ExecucaoCliente({ id }: { id: string }) {
  return ehExecucaoNuvem(id) ? <ExecucaoNoNavegador id={id} /> : <ExecucaoNoServidor id={id} />
}

function ExecucaoNoServidor({ id }: { id: string }) {
  const { dados, erro } = useDadosAoVivo<Detalhe>(`/api/execucoes/${encodeURIComponent(id)}`, (x) => (x?.resumo.status === "rodando" ? 1500 : null))
  async function cancelar() {
    const r = await fetch(`/api/execucoes/${id}/cancelar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
    if (r.ok) toast("Cancelamento solicitado — termina após o item atual")
    else toast.error((await r.json()).erro)
  }
  return (
    <VisaoExecucao
      d={dados}
      erro={erro}
      onCancelar={cancelar}
      acoes={
        <>
          {dados?.arquivos.semPdf && (
            <a className={buttonVariants({ variant: "outline", size: "sm" })} href={`/api/execucoes/${id}/csv?arquivo=sem-pdf`}>
              <DownloadIcon /> Itens sem PDF
            </a>
          )}
          {dados?.arquivos.csv && (
            <a className={buttonVariants({ variant: "outline", size: "sm" })} href={`/api/execucoes/${id}/csv`}>
              <DownloadIcon /> Resultado (CSV)
            </a>
          )}
        </>
      }
    />
  )
}

/** App publicado: a execução roda nesta aba (components/app/nuvem/runner). */
function ExecucaoNoNavegador({ id }: { id: string }) {
  React.useSyncExternalStore(ouvirExecucoes, versaoExecucoes, () => 0)
  const d = execucaoNuvem(id)
  const rodando = d?.resumo.status === "rodando"
  return (
    <VisaoExecucao
      d={d}
      erro={d ? null : "Execução não encontrada neste navegador — no app publicado, cada execução fica no navegador que a rodou."}
      onCancelar={() => {
        cancelarNuvem(id)
        toast("Cancelamento solicitado — termina após o item atual")
      }}
      aviso={rodando ? "Esta execução roda nesta aba do navegador: mantenha-a aberta até terminar (pode navegar pelo app normalmente)." : undefined}
      acoes={
        d && !rodando && d.itens.length > 0 ? (
          <Button variant="outline" size="sm" onClick={() => baixarCsv(d)}>
            <DownloadIcon /> Resultado (CSV)
          </Button>
        ) : null
      }
    />
  )
}

function baixarCsv(d: Detalhe) {
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`
  const linhas = [
    ["arquivo", "fundo", "cnpj", "status", "detalhe", "protocolo", "destino", "quando"],
    ...d.itens.map((i) => [i.arquivo, i.fundo, i.cnpj, i.status, i.detalhe, i.protocolo, i.destino, i.quando]),
  ]
  // BOM: o Excel abre com acentos certos
  const csv = "﻿" + linhas.map((l) => l.map(esc).join(";")).join("\r\n")
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }))
  const a = document.createElement("a")
  a.href = url
  a.download = `${d.resumo.id}.csv`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function VisaoExecucao({
  d,
  erro,
  onCancelar,
  acoes,
  aviso,
}: {
  d: Detalhe | null
  erro: string | null
  onCancelar: () => void
  acoes: React.ReactNode
  aviso?: string
}) {
  const [filtroStatus, setFiltroStatus] = React.useState<StatusItem | null>(null)
  const tema = useTema()
  const [busca, setBusca] = React.useState("")
  const rodando = d?.resumo.status === "rodando"

  if (erro && !d) return <p className="text-sm text-erro">{erro}</p>
  if (!d) return <div className="h-96 animate-pulse rounded-xl border border-border cartao" />

  const { resumo, itens, logs } = d
  const termo = busca.trim().toLowerCase()
  const termoDigitos = termo.replace(/\D/g, "")
  // problemas primeiro (ordem de ORDEM_STATUS), mantendo a ordem de processamento dentro de cada status
  const peso = (s: StatusItem) => ORDEM_STATUS.indexOf(s)
  const visiveis = [...itens].sort((a, b) => peso(a.status) - peso(b.status)).filter(
    (i) =>
      (!filtroStatus || i.status === filtroStatus) &&
      (!termo ||
        i.arquivo.toLowerCase().includes(termo) ||
        (i.fundo ?? "").toLowerCase().includes(termo) ||
        (i.detalhe ?? "").toLowerCase().includes(termo) ||
        (termoDigitos.length >= 3 && (i.cnpj ?? "").includes(termoDigitos)))
  )
  const pct = resumo.total ? Math.round((resumo.processados / resumo.total) * 100) : null

  return (
    <div className="grid gap-6">
      <Link href="/execucoes" className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeftIcon className="size-4" /> Execuções
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <StatusJobBadge status={resumo.status} />
            <TomBadge tom={ehEnvioReal(resumo.modo) ? "erro" : "neutro"}>{rotuloModo(resumo.modo)}</TomBadge>
          </div>
          <h1 className="text-3xl font-medium tracking-tight">
            {TIPO_ROTULO[resumo.tipo as TipoExecucao] ?? resumo.tipo}{" "}
            <span className="font-serif font-normal italic text-muted-foreground">
              — <MarcaAdm cor={tema.adms[resumo.administradora]} className="mb-1 inline-block size-3" /> {resumo.administradora}
            </span>
          </h1>
          <p className="text-xs text-muted-foreground">
            Início {formatarQuando(resumo.inicio)} · {duracao(resumo.inicio, resumo.fim, rodando)}
            {rodando ? " até agora" : ""} · <span className="font-mono">{resumo.id}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {rodando && (
            <Button variant="outline" size="sm" onClick={onCancelar}>
              <SquareIcon /> Cancelar
            </Button>
          )}
          {acoes}
        </div>
      </div>

      {aviso && <div className="rounded-lg border border-info/30 bg-info/5 px-4 py-3 text-sm text-info">{aviso}</div>}
      {resumo.erro && <div className="rounded-lg border border-erro/30 bg-erro/5 px-4 py-3 text-sm text-erro">{resumo.erro}</div>}
      {!rodando && !resumo.erro && resumo.status === "concluido" && <Desfecho contagem={resumo.contagem} simulacao={resumo.modo.startsWith("simular")} />}

      <div className="grid gap-2">
        <div className="flex items-baseline justify-between text-xs text-muted-foreground">
          <span>
            {resumo.processados} de {resumo.total || "?"} arquivo(s)
          </span>
          {pct !== null && <span className="font-mono">{pct}%</span>}
        </div>
        <Progress value={rodando ? pct : 100} />
      </div>

      <div className="flex flex-wrap gap-2">
        <FiltroChip ativo={!filtroStatus} onClick={() => setFiltroStatus(null)} rotulo="Todos" n={itens.length} />
        {ORDEM_STATUS.filter((s) => resumo.contagem[s]).map((s) => (
          <FiltroChip
            key={s}
            ativo={filtroStatus === s}
            onClick={() => setFiltroStatus(filtroStatus === s ? null : s)}
            rotulo={STATUS_ITEM[s].rotulo}
            n={resumo.contagem[s]!}
            tom={STATUS_ITEM[s].tom}
            ajuda={STATUS_ITEM[s].ajuda}
          />
        ))}
        <div className="relative ml-auto w-full sm:w-64">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input placeholder="Buscar fundo, arquivo ou CNPJ" value={busca} onChange={(e) => setBusca(e.target.value)} className="pl-8" />
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-border">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-32">Status</TableHead>
              <TableHead>Arquivo / fundo</TableHead>
              <TableHead className="w-40">CNPJ</TableHead>
              <TableHead>Detalhe</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visiveis.length === 0 && (
              <TableRow>
                <TableCell colSpan={4} className="py-10 text-center text-sm text-muted-foreground">
                  {itens.length ? "Nada com esse filtro." : rodando ? "Aguardando o primeiro resultado…" : "Nenhum arquivo processado."}
                </TableCell>
              </TableRow>
            )}
            {visiveis.map((i, n) => (
              <TableRow key={`${i.arquivo}-${n}`} className="align-top">
                <TableCell>
                  <StatusItemBadge status={i.status} />
                </TableCell>
                <TableCell className="max-w-[22rem] whitespace-normal">
                  <div className="text-[13px] leading-snug">{i.fundo || "—"}</div>
                  <div className="truncate font-mono text-[11px] text-muted-foreground" title={i.arquivo}>
                    {i.arquivo}
                  </div>
                </TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">{formatarCnpj(i.cnpj)}</TableCell>
                <TableCell className="max-w-[28rem] text-xs leading-relaxed whitespace-normal text-muted-foreground">
                  {i.detalhe}
                  {i.protocolo && <div className="mt-1 truncate font-mono text-[11px] text-ok/80" title={i.protocolo}>protocolo: {i.protocolo}</div>}
                  {i.destino && <div className="truncate font-mono text-[11px]" title={i.destino}>→ {i.destino}</div>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <Log linhas={logs} vivo={rodando} />
    </div>
  )
}

/** O fim da execução numa frase: quanto deu certo e quanto precisa de alguém (os problemas já estão no topo da lista). */
function Desfecho({ contagem, simulacao }: { contagem: JobResumo["contagem"]; simulacao: boolean }) {
  const soma = (f: (s: StatusItem) => boolean) => ORDEM_STATUS.filter(f).reduce((n, s) => n + (contagem[s] ?? 0), 0)
  const problemas = soma((s) => STATUS_ITEM[s].tom === "aviso" || STATUS_ITEM[s].tom === "erro")
  const feitos = soma((s) => STATUS_ITEM[s].tom === "ok" || STATUS_ITEM[s].tom === "pronto")
  const ja = soma((s) => STATUS_ITEM[s].tom === "neutro")
  const partes = [
    feitos && `${feitos} ${simulacao ? "seriam feitos" : feitos === 1 ? "feito" : "feitos"}`,
    ja && `${ja} já estavam ok`,
  ].filter(Boolean)
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border px-4 py-3 text-sm",
        problemas ? "border-aviso/30 bg-aviso/5" : "border-ok/30 bg-ok/5"
      )}
    >
      {problemas ? <TriangleAlertIcon className="size-4 text-aviso" aria-hidden /> : <CheckCircle2Icon className="size-4 text-ok" aria-hidden />}
      <span>
        {simulacao ? "Simulação pronta" : "Pronto"}
        {partes.length ? `: ${partes.join(" · ")}` : ""}.
        {problemas > 0 && (
          <span className="text-aviso">
            {" "}
            {problemas} {problemas === 1 ? "precisa" : "precisam"} de alguém — {problemas === 1 ? "está" : "estão"} no topo da lista.
          </span>
        )}
      </span>
      <Link href="/painel" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "ml-auto")}>
        Voltar ao painel
      </Link>
    </div>
  )
}

function FiltroChip({ ativo, onClick, rotulo, n, tom, ajuda }: { ativo: boolean; onClick: () => void; rotulo: string; n: number; tom?: keyof typeof TOM_CLASSES; ajuda?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={ajuda}
      className={cn(
        "inline-flex h-8 items-center gap-2 rounded-full border px-3 text-xs transition-colors",
        ativo ? (tom ? TOM_CLASSES[tom] : "border-foreground/40 bg-foreground/10 text-foreground") : "border-border text-muted-foreground hover:text-foreground"
      )}
    >
      {rotulo}
      <span className="font-mono tabular-nums opacity-80">{n}</span>
    </button>
  )
}

function Log({ linhas, vivo }: { linhas: { quando: string; msg: string }[]; vivo: boolean }) {
  const ref = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    if (vivo && ref.current) ref.current.scrollTop = ref.current.scrollHeight
  }, [linhas.length, vivo])
  return (
    <details className="cartao group rounded-xl border border-border" open={vivo}>
      <summary className="cursor-pointer px-4 py-3 text-xs tracking-[0.12em] text-muted-foreground uppercase select-none">Log ({linhas.length})</summary>
      <div ref={ref} className="max-h-80 overflow-auto border-t border-border px-4 py-3 font-mono text-[11.5px] leading-relaxed">
        {linhas.map((l, i) => (
          <div key={i} className={cn("whitespace-pre-wrap", /ERRO/.test(l.msg) && "text-erro")}>
            <span className="text-muted-foreground/60">{l.quando.length > 8 ? l.quando.slice(11, 19) : l.quando}</span> {l.msg}
          </div>
        ))}
      </div>
    </details>
  )
}
