"use client"

import * as React from "react"
import Link from "next/link"
import { toast } from "sonner"
import { CheckIcon, CircleIcon, Loader2Icon, MinusIcon, PlayIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import type { Painel } from "@/lib/servico"
import { proximoPasso } from "./etapas"
import { TIPOS_NUVEM } from "./nuvem/runner"
import { TIPOS_LOTE, estadoFila, limparFila, ouvirFila, pararFila, rodarFila, type ItemFila } from "./fila"

type Passo = Omit<ItemFila, "estado">

/** Os passos de um clique que dá para rodar agora, um por cliente (anexar no quadro interno, gerar pacote). */
export function passosDoLote(painel: Painel): Passo[] {
  return painel.administradoras.flatMap((a) => {
    const p = proximoPasso(a, painel)
    if (p.tipo !== "executar" || p.modo !== "enviar" || !TIPOS_LOTE.includes(p.canal)) return []
    if (painel.nuvem && !(TIPOS_NUVEM as readonly string[]).includes(p.canal)) return []
    return [{ adm: a.id, nome: a.nome, tipo: p.canal, modo: p.modo, rotulo: p.rotulo }]
  })
}

export function useFila() {
  return React.useSyncExternalStore(ouvirFila, estadoFila, estadoFila)
}

/** Confirmação do lote: lista o que vai rodar e deixa simular tudo antes. */
export function DialogoLote({ passos, painel, aberto, onClose, onTerminou }: { passos: Passo[]; painel: Painel; aberto: boolean; onClose: () => void; onTerminou: () => void }) {
  function ir(simular: boolean) {
    onClose()
    rodarFila(passos, {
      nuvem: painel.nuvem,
      simular,
      aoTerminar: () => {
        const f = estadoFila()
        const erros = f.itens.filter((i) => i.estado === "erro").length
        if (erros) toast.error(`${erros} de ${f.itens.length} passo(s) falharam — veja no topo do painel`)
        else toast.success(simular ? "Simulação de todos pronta" : `Pronto: ${f.itens.length} passo(s) feitos`)
        onTerminou()
      },
    }).catch((e) => toast.error(e instanceof Error ? e.message : String(e)))
  }
  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Fazer {passos.length} passos de uma vez</DialogTitle>
          <DialogDescription className="leading-relaxed">
            Um cliente depois do outro. O que já está no Monday é pulado; um pacote novo substitui o anterior.{" "}
            {painel.nuvem ? "Roda nesta aba — deixe-a aberta." : "Pode fechar o painel; continua rodando."}
          </DialogDescription>
        </DialogHeader>
        <ul className="grid gap-1.5 text-sm">
          {passos.map((p) => (
            <li key={p.adm} className="flex items-center gap-2">
              <PlayIcon className="size-3.5 text-info" aria-hidden />
              <span className="font-medium">{p.nome}</span>
              <span className="text-muted-foreground">· {p.rotulo}</span>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="outline" onClick={() => ir(true)} title="Mostra o que aconteceria, sem anexar nada">
            Só simular
          </Button>
          <Button onClick={() => ir(false)}>Fazer todos</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const ICONE: Record<ItemFila["estado"], React.ReactNode> = {
  esperando: <CircleIcon className="size-3 text-muted-foreground/60" aria-hidden />,
  rodando: <Loader2Icon className="size-3.5 animate-spin text-info" aria-hidden />,
  ok: <CheckIcon className="size-3.5 text-ok" aria-hidden />,
  erro: <XIcon className="size-3.5 text-erro" aria-hidden />,
  pulado: <MinusIcon className="size-3.5 text-muted-foreground" aria-hidden />,
}

/** Andamento do lote (some quando a pessoa dispensa, depois de terminar). */
export function FilaAtiva() {
  const f = useFila()
  if (!f.itens.length) return null
  const feitos = f.itens.filter((i) => i.estado !== "esperando" && i.estado !== "rodando").length
  return (
    <section className="cartao grid gap-2 rounded-xl border border-info/30 px-4 py-3" aria-label="Passos em sequência">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="font-medium">
          {f.rodando ? "Fazendo" : "Feito"} {f.simulacao ? "(simulação) " : ""}
          {feitos} de {f.itens.length}
        </span>
        <span className="ml-auto flex gap-1">
          {f.rodando ? (
            <Button size="xs" variant="ghost" onClick={pararFila} disabled={f.parar}>
              {f.parar ? "Parando depois deste…" : "Parar depois deste"}
            </Button>
          ) : (
            <Button size="xs" variant="ghost" onClick={limparFila}>
              Dispensar
            </Button>
          )}
        </span>
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
        {f.itens.map((i) => (
          <li key={i.adm} className={cn("flex items-center gap-1.5", i.estado === "erro" && "text-erro")} title={i.erro}>
            {ICONE[i.estado]}
            {i.jobId ? (
              <Link href={`/execucoes/${i.jobId}`} className="hover:underline">
                {i.nome}
              </Link>
            ) : (
              i.nome
            )}
            {i.estado === "erro" && i.erro && <span className="max-w-60 truncate text-erro/80">— {i.erro}</span>}
          </li>
        ))}
      </ul>
    </section>
  )
}
