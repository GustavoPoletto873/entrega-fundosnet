"use client"

import * as React from "react"
import { toast } from "sonner"
import { ArrowRightIcon, FolderInputIcon, TriangleAlertIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import type { Painel } from "@/lib/servico"
import { driveAtual } from "./nuvem/drive"
import { SUBPASTA_MOVER, type DestinoMover, type ItemProblema } from "./etapas"

/*
 * "Mover": tira o PDF de onde o painel aponta que ele não deveria estar. A pasta certa já vem marcada quando o
 * app sabe qual é (fundo de outro cliente, relatório achado fora da pasta); dá para escolher outra pasta de
 * relatórios ou só tirar da entrega. No computador quem move é o servidor; no app publicado, o navegador.
 * Nunca sobrescreve, e o aviso de pronto tem "Desfazer".
 */

export type AlvoMover = { titulo: string; itens: ItemProblema[] }

type Movimento = { de: string; para: string }
type Resultado = { movidos: Movimento[]; pulados: { de: string; motivo: string }[]; desfazer: () => Promise<Resultado> }

const pai = (rel: string) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "")
const nome = (rel: string) => rel.split("/").pop() ?? rel
const chave = (p: string) => p.normalize("NFC").toLowerCase().replace(/\/+$/, "")
/** "LIMINE/_CVM/_publicados" → "_CVM/_publicados" (os dois últimos trechos bastam para achar) */
const curto = (rel: string) => rel.split("/").slice(-2).join("/")

async function moverNoNavegador(movs: Movimento[]): Promise<Resultado> {
  const drive = driveAtual()
  const movidos: Movimento[] = []
  const pulados: { de: string; motivo: string }[] = []
  for (const m of movs) {
    try {
      if (chave(pai(m.de)) === chave(m.para)) pulados.push({ de: m.de, motivo: "já está nessa pasta" })
      else {
        const final = await drive.mover(m.de, m.para, "manter")
        if (final) movidos.push({ de: m.de, para: final })
        else pulados.push({ de: m.de, motivo: "já existe um arquivo com esse nome lá" })
      }
    } catch (e) {
      pulados.push({ de: m.de, motivo: e instanceof Error ? e.message : String(e) })
    }
  }
  return { movidos, pulados, desfazer: () => moverNoNavegador(movidos.map((m) => ({ de: m.para, para: pai(m.de) }))) }
}

async function postar(corpo: object): Promise<{ id: string; movidos: Movimento[]; pulados: { de: string; motivo: string }[] }> {
  const r = await fetch("/api/arquivos/mover", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) })
  const j = await r.json()
  if (!r.ok) throw new Error(j.erro || `HTTP ${r.status}`)
  return j
}

async function moverNoComputador(movs: Movimento[]): Promise<Resultado> {
  const j = await postar({ movimentos: movs })
  const desfazer = async (): Promise<Resultado> => {
    const d = await postar({ desfazer: j.id })
    return { ...d, desfazer: () => Promise.reject(new Error("Já desfeito")) }
  }
  return { movidos: j.movidos, pulados: j.pulados, desfazer }
}

/** Move e avisa (com "Desfazer"). `onMudou` recarrega o painel. */
export async function moverArquivos(painel: Painel, movs: Movimento[], onMudou: () => void) {
  const aviso = toast.loading(`Movendo ${movs.length} PDF(s)…`)
  try {
    const r = painel.nuvem ? await moverNoNavegador(movs) : await moverNoComputador(movs)
    const pulos = r.pulados.map((p) => `${nome(p.de)}: ${p.motivo}`).join("\n")
    if (!r.movidos.length) toast.error(`Nada movido${pulos ? `\n${pulos}` : ""}`, { id: aviso })
    else
      toast.success(`${r.movidos.length} PDF(s) movido(s)`, {
        id: aviso,
        description: pulos ? `Ficaram onde estavam:\n${pulos}` : undefined,
        duration: 12_000,
        action: {
          label: "Desfazer",
          onClick: async () => {
            const volta = toast.loading("Voltando…")
            try {
              const d = await r.desfazer()
              toast.success(`${d.movidos.length} PDF(s) de volta ao lugar`, { id: volta, description: d.pulados.map((p) => `${nome(p.de)}: ${p.motivo}`).join("\n") || undefined })
            } catch (e) {
              toast.error(e instanceof Error ? e.message : String(e), { id: volta })
            }
            onMudou()
          },
        },
      })
  } catch (e) {
    toast.error(e instanceof Error ? e.message : String(e), { id: aviso })
  }
  onMudou()
}

/** sugerido = cada arquivo para onde o app sugere para ele (vários itens com sugestões diferentes) */
type Escolha = DestinoMover | "outra" | "sugerido"

/** Confirmação: quais arquivos (com o destino de cada um) e para onde — a pasta certa já vem marcada. */
export function DialogoMover({ alvo, painel, onClose, onMudou }: { alvo: AlvoMover | null; painel: Painel; onClose: () => void; onMudou: () => void }) {
  return (
    <Dialog open={!!alvo} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-lg">{alvo && <ConteudoMover key={alvo.titulo + alvo.itens.map((i) => i.chave).join()} alvo={alvo} painel={painel} onClose={onClose} onMudou={onMudou} />}</DialogContent>
    </Dialog>
  )
}

function ConteudoMover({ alvo, painel, onClose, onMudou }: { alvo: AlvoMover; painel: Painel; onClose: () => void; onMudou: () => void }) {
  const itens = alvo.itens.filter((i) => i.mover?.arquivos.length)
  const arquivos = itens.flatMap((i) => i.mover!.arquivos.map((a) => ({ ...a, item: i })))
  const temCerta = arquivos.some((a) => a.certa)
  const temSubstituidos = itens.some((i) => i.mover!.padrao === "substituidos")
  // itens com sugestões diferentes (ex.: um vai para a pasta do outro cliente, outro sai da entrega)
  const misto = new Set(itens.map((i) => i.mover!.padrao)).size > 1

  const [marcados, setMarcados] = React.useState(() => new Set(itens.flatMap((i) => (i.mover!.marcados ? i.mover!.arquivos.map((a) => a.caminho) : []))))
  const [escolha, setEscolha] = React.useState<Escolha>(() => {
    if (misto) return "sugerido"
    const p = itens[0]?.mover?.padrao ?? "fora"
    return p === "certa" && !temCerta ? "fora" : p
  })
  const [outra, setOutra] = React.useState("")

  /** a opção que vale para este arquivo ("sugerido" = a sugestão do item dele) */
  const opcaoDe = (a: (typeof arquivos)[number]): Exclude<Escolha, "sugerido"> => (escolha === "sugerido" ? a.item.mover!.padrao : escolha)
  const paraDe = (a: (typeof arquivos)[number]): string | null => {
    const o = opcaoDe(a)
    if (o === "certa") return a.certa?.caminho ?? null
    if (o === "outra") return outra || null
    return `${pai(a.caminho)}/${SUBPASTA_MOVER[o]}`
  }
  const movimentos = arquivos.flatMap((a) => {
    const para = marcados.has(a.caminho) ? paraDe(a) : null
    return para && chave(para) !== chave(pai(a.caminho)) ? [{ de: a.caminho, para }] : []
  })
  const avisos = [...new Set(arquivos.filter((a) => marcados.has(a.caminho) && opcaoDe(a) === "certa" && a.certa?.aviso).map((a) => a.certa!.aviso!))]
  // a pasta certa de todos é a mesma? então o rótulo dela vai na opção
  const certas = [...new Set(arquivos.filter((a) => a.certa).map((a) => a.certa!.rotulo))]

  const alternar = (c: string, v: boolean) =>
    setMarcados((m) => {
      const n = new Set(m)
      if (v) n.add(c)
      else n.delete(c)
      return n
    })

  // pastas de relatório de todos os clientes, por cliente
  const porCliente = React.useMemo(() => {
    const m = new Map<string, Painel["pastas"]>()
    for (const p of painel.pastas ?? []) m.set(p.admNome, [...(m.get(p.admNome) ?? []), p])
    return [...m]
  }, [painel.pastas])

  function confirmar() {
    onClose()
    void moverArquivos(painel, movimentos, onMudou)
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <FolderInputIcon className="size-4 text-info" aria-hidden />
          Mover {itens.length === 1 ? itens[0].titulo : `${arquivos.length} PDFs`}
        </DialogTitle>
        <DialogDescription className="leading-relaxed">
          {alvo.titulo}. O arquivo sai de onde está e vai para a pasta escolhida — nada é apagado nem sobrescrito, e dá para desfazer logo depois.
        </DialogDescription>
      </DialogHeader>

      <fieldset className="grid gap-1.5">
        <legend className="mb-1.5 text-xs text-muted-foreground">Para onde</legend>
        {misto && <Opcao valor="sugerido" escolha={escolha} onEscolher={setEscolha} titulo="Sugerido" detalhe="cada um para onde o app indica (abaixo)" />}
        {temCerta && (
          <Opcao valor="certa" escolha={escolha} onEscolher={setEscolha} titulo="Pasta certa" detalhe={certas.length === 1 ? certas[0] : "a de cada fundo (abaixo)"} />
        )}
        <Opcao valor="fora" escolha={escolha} onEscolher={setEscolha} titulo="Tirar da entrega" detalhe={`subpasta “${SUBPASTA_MOVER.fora}” ao lado — o app não lê`} />
        {temSubstituidos && <Opcao valor="substituidos" escolha={escolha} onEscolher={setEscolha} titulo="Versão antiga" detalhe={`subpasta “${SUBPASTA_MOVER.substituidos}” ao lado — o app não lê`} />}
        <Opcao valor="outra" escolha={escolha} onEscolher={setEscolha} titulo="Outra pasta" detalhe="uma pasta de relatórios de qualquer cliente">
          {escolha === "outra" && (
            <select
              value={outra}
              onChange={(e) => setOutra(e.target.value)}
              aria-label="Pasta de destino"
              className="mt-1.5 h-8 w-full rounded-lg border border-input bg-background px-2 text-sm dark:bg-input/30"
            >
              <option value="">Escolha a pasta…</option>
              {porCliente.map(([cliente, pastas]) => (
                <optgroup key={cliente} label={cliente}>
                  {pastas.map((p) => (
                    <option key={p.caminho} value={p.caminho}>
                      {p.admNome} · {p.rotulo}
                      {p.existe ? "" : " (será criada)"}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          )}
        </Opcao>
      </fieldset>

      {avisos.map((a) => (
        <p key={a} className="flex items-start gap-2 rounded-lg border border-aviso/30 bg-aviso/5 px-3 py-2 text-xs text-aviso">
          <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {a}
        </p>
      ))}

      <ul className="grid max-h-64 gap-1 overflow-y-auto text-xs">
        {arquivos.map((a) => {
          const para = paraDe(a)
          const mesma = !!para && chave(para) === chave(pai(a.caminho))
          return (
            <li key={a.caminho} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2.5 rounded-md px-1 py-1.5 hover:bg-muted/40">
              <Checkbox checked={marcados.has(a.caminho)} onCheckedChange={(v) => alternar(a.caminho, !!v)} aria-label={`Mover ${nome(a.caminho)}`} className="mt-0.5" />
              <span className="grid min-w-0 gap-0.5">
                <span className="truncate font-mono text-[11px] text-foreground/90" title={a.caminho}>
                  {nome(a.caminho)}
                </span>
                <span className={cn("flex min-w-0 items-center gap-1 text-muted-foreground", !marcados.has(a.caminho) && "opacity-60")}>
                  <span className="truncate" title={pai(a.caminho)}>
                    {curto(pai(a.caminho))}
                  </span>
                  <ArrowRightIcon className="size-3 shrink-0" aria-hidden />
                  <span className={cn("truncate", (!para || mesma) && "text-aviso")} title={para ?? undefined}>
                    {!para
                      ? escolha === "outra"
                        ? "escolha a pasta"
                        : "sem pasta certa — fica onde está"
                      : mesma
                        ? "já está aqui"
                        : // subpasta ao lado do arquivo: só o nome dela
                          chave(para).startsWith(chave(pai(a.caminho)) + "/")
                          ? `${para.slice(pai(a.caminho).length + 1)} (ao lado)`
                          : para}
                  </span>
                </span>
              </span>
            </li>
          )
        })}
      </ul>

      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button onClick={confirmar} disabled={!movimentos.length}>
          <FolderInputIcon data-icon="inline-start" aria-hidden />
          {movimentos.length ? `Mover ${movimentos.length} PDF${movimentos.length === 1 ? "" : "s"}` : "Mover"}
        </Button>
      </DialogFooter>
    </>
  )
}

function Opcao({
  valor,
  escolha,
  onEscolher,
  titulo,
  detalhe,
  children,
}: {
  valor: Escolha
  escolha: Escolha
  onEscolher: (v: Escolha) => void
  titulo: string
  detalhe: string
  children?: React.ReactNode
}) {
  const ativa = escolha === valor
  return (
    <label className={cn("grid cursor-pointer grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 rounded-lg border px-3 py-2 transition-colors", ativa ? "border-info/50 bg-info/5" : "border-border hover:bg-muted/40")}>
      <input type="radio" name="destino-mover" checked={ativa} onChange={() => onEscolher(valor)} className="mt-1 accent-[var(--color-info)]" />
      <span className="grid min-w-0">
        <span className="text-sm font-medium">{titulo}</span>
        <span className="truncate text-xs text-muted-foreground" title={detalhe}>
          {detalhe}
        </span>
        {children}
      </span>
    </label>
  )
}
