"use client"

import * as React from "react"
import { toast } from "sonner"
import { CheckIcon, FolderOpenIcon, HardDriveIcon, TriangleAlertIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { autorizarDrive, escolherPasta, type EstadoDrive } from "./drive"

/** Nome da pasta do trimestre (último trecho de pastaBase, ex.: "3T2026"). */
const nomeRaiz = (pastaBase: string) => pastaBase.split(/[\\/]/).filter(Boolean).pop() ?? pastaBase

async function tentar(f: () => Promise<unknown>, ok: () => void) {
  try {
    if ((await f()) === false) return toast.error("O navegador não liberou o acesso à pasta.")
    ok()
  } catch (e) {
    // fechar o seletor sem escolher não é erro
    if (e instanceof DOMException && e.name === "AbortError") return
    toast.error(e instanceof Error ? e.message : String(e))
  }
}

/** Aparece no lugar do painel enquanto o Drive não está conectado (app publicado). */
export function CartaoDrive({ estado, raiz, onConectou }: { estado: EstadoDrive; raiz: string; onConectou: () => void }) {
  const nome = nomeRaiz(raiz)
  if (estado.tipo === "sem-suporte")
    return (
      <div className="flex gap-3 rounded-xl border border-erro/30 bg-erro/5 p-4 text-sm text-erro">
        <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
        <p>Este navegador não acessa pastas do computador. Abra o app no Chrome ou no Edge, no computador onde o Google Drive está instalado.</p>
      </div>
    )
  const autorizar = estado.tipo === "autorizar"
  return (
    <section className="flex flex-wrap items-center gap-4 rounded-xl border border-info/30 bg-info/5 p-5">
      <HardDriveIcon className="size-6 shrink-0 text-info" aria-hidden />
      <div className="grid min-w-60 flex-1 gap-1">
        <h2 className="text-sm font-medium">{autorizar ? `Confirme o acesso à pasta ${estado.nome}` : `Conecte a pasta ${nome} do Drive`}</h2>
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          {autorizar
            ? "O navegador pede essa confirmação a cada vez que é aberto. Os arquivos continuam no seu Drive; o app só lê as pastas de relatórios e grava protocolos e pacotes."
            : `Escolha a pasta do trimestre no Google Drive deste computador (${raiz}). É ela que o painel lê e onde os protocolos e pacotes são gravados — nada sai do Drive além do que é enviado à CVM e ao Monday.`}
        </p>
      </div>
      {autorizar ? (
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" onClick={() => tentar(() => escolherPasta(nome), onConectou)}>
            Outra pasta
          </Button>
          <Button size="sm" onClick={() => tentar(autorizarDrive, onConectou)}>
            <CheckIcon /> Permitir acesso
          </Button>
        </div>
      ) : (
        <Button size="sm" onClick={() => tentar(() => escolherPasta(nome), onConectou)}>
          <FolderOpenIcon /> Escolher a pasta {nome}
        </Button>
      )}
    </section>
  )
}

/** Indicador na faixa de conexões (app publicado), com a troca de pasta. */
export function PilulaDrive({ estado, raiz, onMudou }: { estado: EstadoDrive; raiz: string; onMudou: () => void }) {
  const ok = estado.tipo === "conectado"
  return (
    <li className="flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-xs">
      {ok ? <CheckIcon className="size-3.5 text-ok" aria-hidden /> : <TriangleAlertIcon className="size-3.5 text-aviso" aria-hidden />}
      <span className="font-medium">Drive</span>
      <span className="text-muted-foreground">{ok ? estado.nome : estado.tipo === "autorizar" ? "confirmar acesso" : "não conectado"}</span>
      {ok && (
        <button type="button" className="text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" onClick={() => tentar(() => escolherPasta(nomeRaiz(raiz)), onMudou)}>
          trocar
        </button>
      )}
    </li>
  )
}
