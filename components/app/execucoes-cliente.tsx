"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { listaNuvem, ouvirExecucoes, versaoExecucoes } from "./nuvem/runner"
import { useTema } from "./tema/use-tema"
import { MarcaAdm } from "./tema/personalizar"
import { useDadosAoVivo } from "./use-dados"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { JobResumo } from "@/lib/jobs"
import type { TipoExecucao } from "@/lib/servico"
import { StatusJobBadge, TomBadge } from "./status-badge"
import { TIPO_ROTULO, duracao, ehEnvioReal, formatarQuando, resumoContagem, rotuloModo } from "./rotulos"

export function ExecucoesCliente() {
  const router = useRouter()
  const tema = useTema()
  const { dados: doServidor } = useDadosAoVivo<JobResumo[]>("/api/execucoes", (l) => (l?.some((j) => j.status === "rodando") ? 3000 : null))
  // app publicado: as execuções rodam (e ficam guardadas) neste navegador
  const versao = React.useSyncExternalStore(ouvirExecucoes, versaoExecucoes, () => 0)
  const lista = React.useMemo(
    () => (doServidor === null ? null : [...listaNuvem(), ...doServidor].sort((a, b) => b.inicio.localeCompare(a.inicio))),
    [doServidor, versao] // eslint-disable-line react-hooks/exhaustive-deps -- versao: a lista do navegador mudou
  )

  return (
    <div className="grid gap-6">
      <div>
        <p className="mb-2 text-xs tracking-[0.12em] text-muted-foreground uppercase">Histórico</p>
        <h1 className="text-4xl font-medium tracking-tight">
          Execuções <span className="font-serif font-normal italic text-muted-foreground">anteriores</span>
        </h1>
      </div>
      <div className="overflow-hidden rounded-xl border border-border">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-32">Início</TableHead>
              <TableHead>Execução</TableHead>
              <TableHead className="w-36">Status</TableHead>
              <TableHead className="w-24 text-right">Arquivos</TableHead>
              <TableHead>Resultado</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {lista === null && (
              <TableRow>
                <TableCell colSpan={5} className="py-10 text-center text-sm text-muted-foreground">
                  Carregando…
                </TableCell>
              </TableRow>
            )}
            {lista?.length === 0 && (
              <TableRow>
                <TableCell colSpan={5} className="py-10 text-center text-sm text-muted-foreground">
                  Nenhuma execução ainda.
                </TableCell>
              </TableRow>
            )}
            {lista?.map((j) => (
              <TableRow key={j.id} className="cursor-pointer" onClick={() => router.push(`/execucoes/${j.id}`)}>
                <TableCell className="text-xs text-muted-foreground">
                  {formatarQuando(j.inicio)}
                  <div className="text-[11px] opacity-70">{duracao(j.inicio, j.fim, j.status === "rodando")}</div>
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2 text-[13px]">
                    {TIPO_ROTULO[j.tipo as TipoExecucao] ?? j.tipo}
                    <span className="flex items-center gap-1.5 text-muted-foreground">
                      · <MarcaAdm cor={tema.adms[j.administradora]} /> {j.administradora}
                    </span>
                    <TomBadge tom={ehEnvioReal(j.modo) ? "erro" : "neutro"}>{rotuloModo(j.modo)}</TomBadge>
                  </div>
                </TableCell>
                <TableCell>
                  <StatusJobBadge status={j.status} />
                </TableCell>
                <TableCell className="text-right font-mono text-xs tabular-nums">
                  {j.processados}/{j.total}
                </TableCell>
                <TableCell className="max-w-80 truncate text-xs text-muted-foreground">{resumoContagem(j.contagem, 4) || j.erro || "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}
