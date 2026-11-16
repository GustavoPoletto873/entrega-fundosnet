"use client"

import * as React from "react"
import { ChevronRightIcon, RotateCcwIcon, TriangleAlertIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { descreverPintura, pinturaCss, type Pintura, type TipoPintura } from "@/lib/tema/pintura"
import { SeletorCor } from "./seletor-cor"

/** Amostra de uma pintura sobre xadrez (mostra a transparência). */
export function AmostraPintura({ pintura, className }: { pintura: Pintura; className?: string }) {
  return (
    <span className={cn("xadrez block shrink-0 overflow-hidden rounded-md ring-1 ring-border", className)} aria-hidden>
      <span className="block size-full" style={{ background: pinturaCss(pintura) }} />
    </span>
  )
}

type Props = {
  rotulo: string
  /** texto curto sob o rótulo quando está no padrão */
  padraoTexto?: string
  valor: Pintura | null
  /** de onde a edição começa quando ainda está no padrão */
  padrao: Pintura
  onChange: (p: Pintura | null) => void
  tipos?: TipoPintura[]
  semAlfa?: boolean
  aviso?: string | null
  className?: string
}

/** Linha de configuração: amostra + rótulo; abre o seletor; volta ao padrão com um clique. */
export function CampoPintura({ rotulo, padraoTexto = "Padrão do tema", valor, padrao, onChange, tipos, semAlfa, aviso, className }: Props) {
  const atual = valor ?? padrao
  return (
    <div className={cn("grid grid-cols-1 gap-1.5", className)}>
      <div className="flex items-center gap-1.5">
        <Popover>
          <PopoverTrigger
            render={
              <button
                type="button"
                className="group flex min-w-0 flex-1 items-center gap-3 rounded-lg border border-border px-2.5 py-2 text-left transition-colors outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-accent/60"
              />
            }
          >
            <AmostraPintura pintura={atual} className="size-8" />
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium">{rotulo}</span>
              <span className="block truncate font-mono text-[11px] text-muted-foreground">{valor ? descreverPintura(valor) : padraoTexto}</span>
            </span>
            <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-data-popup-open:rotate-90" aria-hidden />
          </PopoverTrigger>
          <PopoverContent side="left" align="start" sideOffset={10} className="w-[22rem] max-w-[calc(100vw-1.5rem)] p-3">
            <SeletorCor valor={atual} onChange={onChange} tipos={tipos} semAlfa={semAlfa} />
          </PopoverContent>
        </Popover>
        {valor && (
          <button
            type="button"
            onClick={() => onChange(null)}
            title="Voltar ao padrão"
            aria-label={`${rotulo}: voltar ao padrão`}
            className="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <RotateCcwIcon className="size-3.5" />
          </button>
        )}
      </div>
      {aviso && (
        <p className="flex gap-1.5 text-[11px] leading-snug text-aviso">
          <TriangleAlertIcon className="mt-px size-3.5 shrink-0" aria-hidden />
          {aviso}
        </p>
      )}
    </div>
  )
}
