"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { ChevronDownIcon, ShieldAlertIcon, TriangleAlertIcon } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { cn } from "@/lib/utils"
import type { AdmPainel, Painel, TipoExecucao } from "@/lib/servico"
import type { DivergenciaPainel } from "@/lib/conferencia"
import { TIPO_ROTULO, pdfsPara } from "./rotulos"
import { enviaveis } from "./etapas"
import { TIPOS_NUVEM, iniciarExecucaoNuvem } from "./nuvem/runner"

type Opcao = { valor: string; rotulo: string; real?: boolean }

const MODOS: Record<TipoExecucao, Opcao[]> = {
  fundosnet: [
    { valor: "simular", rotulo: "Simular" },
    { valor: "organizar", rotulo: "Organizar entregues" },
    { valor: "enviar", rotulo: "Enviar à CVM", real: true },
  ],
  interno: [
    { valor: "simular", rotulo: "Simular" },
    { valor: "enviar", rotulo: "Anexar", real: true },
  ],
  pacote: [
    { valor: "simular", rotulo: "Simular" },
    { valor: "enviar", rotulo: "Gerar e anexar", real: true },
  ],
  monday: [
    { valor: "simular", rotulo: "Simular" },
    { valor: "enviar", rotulo: "Anexar", real: true },
  ],
  email: [
    { valor: "simular", rotulo: "Simular" },
    { valor: "rascunho", rotulo: "Rascunhos" },
    { valor: "enviar", rotulo: "Enviar", real: true },
  ],
}

/** Título da janela e texto do botão principal, por tipo e modo. */
const ACAO: Record<TipoExecucao, Record<string, { titulo: string; botao: string }>> = {
  fundosnet: {
    simular: { titulo: "Simular o envio à CVM", botao: "Simular" },
    organizar: { titulo: "Organizar o que já foi entregue", botao: "Organizar" },
    enviar: { titulo: "Enviar à CVM", botao: "Enviar à CVM" },
  },
  interno: {
    simular: { titulo: "Simular o quadro interno", botao: "Simular" },
    enviar: { titulo: "Anexar no quadro interno", botao: "Anexar no Monday" },
  },
  pacote: {
    simular: { titulo: "Simular o pacote", botao: "Simular" },
    enviar: { titulo: "Gerar o pacote do cliente", botao: "Gerar e anexar" },
  },
  monday: {
    simular: { titulo: "Simular o board EXT", botao: "Simular" },
    enviar: { titulo: "Anexar no board EXT", botao: "Anexar" },
  },
  email: {
    simular: { titulo: "Simular os e-mails", botao: "Simular" },
    rascunho: { titulo: "Preparar os e-mails", botao: "Gerar rascunhos" },
    enviar: { titulo: "Enviar os e-mails", botao: "Enviar e-mails" },
  },
}

/**
 * Sai para fora e não tem volta (entrega na CVM, e-mail enviado, anexo no board que o cliente vê por fundo):
 * pede para digitar ENVIAR. Anexar no quadro interno e gerar o pacote são substituíveis: um clique basta.
 */
const pedeDigitar = (tipo: TipoExecucao, modo: string) => modo === "enviar" && (tipo === "fundosnet" || tipo === "email" || tipo === "monday")

function Segmentado({ opcoes, valor, onChange }: { opcoes: Opcao[]; valor: string; onChange: (v: string) => void }) {
  return (
    <div className="inline-flex flex-wrap rounded-lg border border-border bg-muted/40 p-0.5">
      {opcoes.map((o) => (
        <button
          key={o.valor}
          type="button"
          onClick={() => onChange(o.valor)}
          className={cn(
            "rounded-md px-3 py-1.5 text-[13px] transition-colors",
            valor === o.valor ? (o.real ? "bg-erro/15 text-erro" : "bg-foreground text-background") : "text-muted-foreground hover:text-foreground"
          )}
        >
          {o.rotulo}
        </button>
      ))}
    </div>
  )
}

export type AlvoExecucao = { adm: AdmPainel; tipo: TipoExecucao; modoInicial?: string }

/** Divergências CVM × Monday que esta execução publicaria (as outras não passam por ela). */
function divergenciasDa(adm: AdmPainel, tipo: TipoExecucao, modo: string, filtro: string): DivergenciaPainel[] {
  const todas = adm.conferencia?.divergentes ?? []
  const onde: DivergenciaPainel["onde"][] =
    tipo === "fundosnet"
      ? modo === "organizar"
        ? []
        : ["origem"]
      : tipo === "pacote"
        ? [adm.canais.includes("fundosnet") ? "publicados" : "origem", "nix"]
        : tipo === "email"
          ? ["origem"]
          : []
  if (!onde.length) return []
  const f = filtro.trim().toLowerCase()
  const digitos = f.replace(/\D/g, "")
  // mesmo filtro da execução (nome do arquivo ou CNPJ) — o pacote ignora filtro
  const casa = (d: DivergenciaPainel) => tipo === "pacote" || !f || d.arquivo.toLowerCase().includes(f) || (!!digitos && d.cnpj.includes(digitos))
  const vistos = new Set<string>()
  return todas.filter((d) => onde.includes(d.onde) && casa(d) && !vistos.has(d.cnpj) && vistos.add(d.cnpj))
}

const cnpjFormatado = (c: string) => c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5")

export function ExecutarDialog({ alvo, painel, onClose }: { alvo: AlvoExecucao | null; painel: Painel | null; onClose: () => void }) {
  return (
    <Dialog open={!!alvo} onOpenChange={(aberto) => !aberto && onClose()}>
      {/* key: reinicia o formulário a cada abertura */}
      {alvo && <Formulario key={`${alvo.adm.id}-${alvo.tipo}-${alvo.modoInicial}`} alvo={alvo} painel={painel} onClose={onClose} />}
    </Dialog>
  )
}

function Formulario({ alvo, painel, onClose }: { alvo: AlvoExecucao; painel: Painel | null; onClose: () => void }) {
  const router = useRouter()
  const { adm, tipo } = alvo
  const [modo, setModo] = React.useState(alvo.modoInicial ?? "simular")
  const [formato, setFormato] = React.useState("fundo")
  const [limite, setLimite] = React.useState("")
  const [filtro, setFiltro] = React.useState("")
  const [visivel, setVisivel] = React.useState(false)
  const [organizar, setOrganizar] = React.useState(false)
  // anexar no quadro interno em seguida: marcado por padrão só no envio real (Organizar não deve escrever no Monday sem a pessoa pedir)
  const [escolhaEncadear, setEncadear] = React.useState<boolean | null>(null)
  const encadear = escolhaEncadear ?? (modo === "enviar" && adm.canais.includes("interno"))
  const [confirmacao, setConfirmacao] = React.useState("")
  const [enviando, setEnviando] = React.useState(false)
  // fundos com divergência CVM × Monday que a pessoa decidiu publicar mesmo assim (desmarcados por padrão)
  const [liberar, setLiberar] = React.useState<Set<string>>(() => new Set())
  // aberto de cara quando a pessoa pediu "com opções" (simulação a partir do painel lateral)
  const [opcoes, setOpcoes] = React.useState(alvo.modoInicial === "simular")

  const nuvem = !!painel?.nuvem
  const indisponivel = nuvem && !(TIPOS_NUVEM as readonly string[]).includes(tipo)
  const real = MODOS[tipo].find((m) => m.valor === modo)?.real ?? false
  const digitar = pedeDigitar(tipo, modo)
  const divergencias = divergenciasDa(adm, tipo, modo, filtro)
  const liberados = divergencias.filter((d) => liberar.has(d.cnpj)).map((d) => d.cnpj)
  // o pacote é um só: com divergência não liberada ele não sai (os outros canais só deixam o fundo de fora)
  const pacoteTravado = tipo === "pacote" && real && liberados.length < divergencias.length
  const podeIr = !enviando && !indisponivel && !pacoteTravado && (!digitar || confirmacao === "ENVIAR")
  const acao = ACAO[tipo][modo] ?? { titulo: TIPO_ROTULO[tipo], botao: "Executar" }

  async function executar(m: string) {
    const ehReal = MODOS[tipo].find((o) => o.valor === m)?.real ?? false
    // o servidor exige a palavra; sem digitar, a confirmação é o clique no botão
    const conf = ehReal ? (pedeDigitar(tipo, m) ? confirmacao : "ENVIAR") : undefined
    setEnviando(true)
    try {
      if (nuvem) {
        // app publicado: o navegador orquestra (lê o Drive, chama o servidor item a item)
        const id = iniciarExecucaoNuvem({
          tipo: tipo as (typeof TIPOS_NUVEM)[number],
          adm: adm.id,
          modo: m,
          limite: limite ? Number(limite) : undefined,
          filtro: filtro || undefined,
          organizar: tipo === "fundosnet" && ehReal ? organizar : undefined,
          encadearMonday: tipo === "fundosnet" && m !== "simular" ? encadear : undefined,
          confirmacao: conf,
          liberar: liberados.length ? liberados : undefined,
        })
        toast.success("Começou — deixe esta aba aberta até terminar")
        onClose()
        router.push(`/execucoes/${id}`)
        return
      }
      const r = await fetch("/api/execucoes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tipo,
          adm: adm.id,
          modo: m,
          formato: tipo === "monday" ? formato : undefined,
          limite: limite ? Number(limite) : undefined,
          filtro: filtro || undefined,
          visivel: tipo === "fundosnet" ? visivel : undefined,
          organizar: tipo === "fundosnet" && ehReal ? organizar : undefined,
          encadearMonday: tipo === "fundosnet" && m !== "simular" ? encadear : undefined,
          confirmacao: conf,
          liberar: liberados.length ? liberados : undefined,
        }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.erro || `HTTP ${r.status}`)
      toast.success("Começou")
      onClose()
      router.push(`/execucoes/${j.id}`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
      setEnviando(false)
    }
  }

  const board = `“${adm.monday?.board ?? adm.monday?.boardId}”`
  const n = tipo === "fundosnet" && modo === "enviar" ? enviaveis(adm) : pdfsPara(adm, tipo)
  const oQue: Record<TipoExecucao, string> = {
    fundosnet:
      modo === "organizar"
        ? "Não envia nada. Salva o protocolo do que o Fundos.NET já mostra como entregue (inclusive por outra pessoa) e move o PDF para Publicados."
        : `Entrega ${n} ${n === 1 ? "relatório" : "relatórios"} da ${adm.nome} à CVM (ref ${painel?.trimestre.dataReferencia}). É público e só se corrige reapresentando.`,
    interno: `Anexa protocolos e relatórios da ${adm.nome} no quadro interno (Lastro 2026), fundo a fundo. O que já está lá é pulado.`,
    pacote: `Gera os 2 zips da ${adm.nome} e anexa no board ${board}, que o cliente vê. Substitui os zips anteriores.`,
    monday: `Anexa cada PDF no item do fundo no board ${board}, que o cliente vê. Item que já tem relatório não recebe outro.`,
    email:
      modo === "rascunho"
        ? `Monta os e-mails para ${adm.email?.para.join(", ") || "(ninguém configurado)"}, sem enviar.`
        : `Manda de ${painel?.email.remetente} para ${adm.email?.para.join(", ") || "(ninguém configurado)"}.`,
  }

  return (
    <DialogContent className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>
          {acao.titulo} <span className="font-serif text-lg font-normal italic text-muted-foreground">— {adm.nome}</span>
        </DialogTitle>
        <DialogDescription className="leading-relaxed">{modo === "simular" ? "Confere tudo e mostra o que aconteceria, sem entregar nada." : oQue[tipo]}</DialogDescription>
      </DialogHeader>

      <div className="grid gap-4">
        {indisponivel && (
          <p className="rounded-lg border border-aviso/30 bg-aviso/5 p-3 text-[13px] leading-relaxed text-aviso">{TIPO_ROTULO[tipo]} ainda só roda no app do computador.</p>
        )}

        {tipo === "fundosnet" && modo === "enviar" && adm.canais.includes("interno") && (
          <label className="flex items-center gap-2.5 text-sm">
            <Checkbox checked={encadear} onCheckedChange={(v) => setEncadear(!!v)} />
            Depois, anexar os protocolos no quadro interno
          </label>
        )}

        {divergencias.length > 0 && (
          <Liberar divergencias={divergencias} liberar={liberar} setLiberar={setLiberar} pacote={tipo === "pacote"} aberto={tipo === "pacote" && real} />
        )}

        {digitar && (
          <div className="grid gap-2 rounded-lg border border-erro/30 bg-erro/5 p-3">
            <Label htmlFor="confirmacao" className="flex gap-2 text-[13px] font-normal leading-relaxed text-erro">
              <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                Não tem volta. Digite <span className="font-mono font-medium">ENVIAR</span> para confirmar.
              </span>
            </Label>
            <Input id="confirmacao" autoComplete="off" value={confirmacao} onChange={(e) => setConfirmacao(e.target.value)} className="font-mono" />
          </div>
        )}

        <div className="grid gap-3">
          <button
            type="button"
            onClick={() => setOpcoes((v) => !v)}
            aria-expanded={opcoes}
            className="flex w-fit items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <ChevronDownIcon className={cn("size-3.5 transition-transform", !opcoes && "-rotate-90")} aria-hidden />
            Mais opções
          </button>
          {opcoes && (
            <div className="grid gap-4 rounded-lg border border-border p-3">
              <div className="grid gap-2">
                <Label>Modo</Label>
                <Segmentado opcoes={MODOS[tipo]} valor={modo} onChange={(v) => (setModo(v), setConfirmacao(""))} />
              </div>
              {tipo === "monday" && (
                <div className="grid gap-2">
                  <Label>Formato</Label>
                  <Segmentado
                    opcoes={[
                      { valor: "fundo", rotulo: "Cada PDF no item do fundo" },
                      { valor: "zip", rotulo: "Zip por pasta (Parte N)" },
                    ]}
                    valor={formato}
                    onChange={setFormato}
                  />
                </div>
              )}
              {tipo !== "pacote" && (
                <div className="grid grid-cols-[110px_1fr] gap-3">
                  <div className="grid gap-2">
                    <Label htmlFor="limite">Limite</Label>
                    <Input id="limite" inputMode="numeric" placeholder="todos" value={limite} onChange={(e) => setLimite(e.target.value.replace(/\D/g, ""))} />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="filtro">Só este fundo (nome ou CNPJ)</Label>
                    <Input id="filtro" placeholder="todos" value={filtro} onChange={(e) => setFiltro(e.target.value)} />
                  </div>
                </div>
              )}
              {tipo === "fundosnet" && (
                <div className="grid gap-2.5">
                  {!nuvem && (
                    <label className="flex items-center gap-2.5 text-sm">
                      <Checkbox checked={visivel} onCheckedChange={(v) => setVisivel(!!v)} />
                      Mostrar o navegador durante a execução
                    </label>
                  )}
                  {real && (
                    <label className="flex items-center gap-2.5 text-sm">
                      <Checkbox checked={organizar} onCheckedChange={(v) => setOrganizar(!!v)} />
                      Para os já entregues: salvar protocolo e mover para Publicados
                    </label>
                  )}
                  {modo === "organizar" && adm.canais.includes("interno") && (
                    <label className="flex items-center gap-2.5 text-sm">
                      <Checkbox checked={encadear} onCheckedChange={(v) => setEncadear(!!v)} />
                      Depois, anexar os protocolos no quadro interno
                    </label>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <DialogFooter className="sm:items-center">
        {nuvem && !indisponivel && <span className="text-[11px] text-muted-foreground sm:mr-auto">Roda nesta aba — deixe-a aberta até terminar.</span>}
        {pacoteTravado && <span className="text-xs text-erro sm:mr-auto">Libere ou resolva os fundos acima para gerar o pacote</span>}
        <Button variant="ghost" onClick={onClose}>
          Cancelar
        </Button>
        {modo !== "simular" && (
          <Button variant="outline" onClick={() => executar("simular")} disabled={enviando || indisponivel} title="Mostra o que aconteceria, sem entregar nada">
            Só simular
          </Button>
        )}
        <Button onClick={() => executar(modo)} disabled={!podeIr} className={cn(digitar && "bg-erro text-black hover:bg-erro/85")}>
          {enviando ? "Começando…" : acao.botao}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}

/** Fundos que não batem com a CVM/Monday: ficam de fora, a menos que a pessoa libere um a um. */
function Liberar({
  divergencias,
  liberar,
  setLiberar,
  pacote,
  aberto: abertoInicial,
}: {
  divergencias: DivergenciaPainel[]
  liberar: Set<string>
  setLiberar: React.Dispatch<React.SetStateAction<Set<string>>>
  pacote: boolean
  aberto: boolean
}) {
  // pacote real: a lista aparece sempre (o botão só libera com todos resolvidos ou liberados)
  const [abriu, setAberto] = React.useState(false)
  const aberto = abertoInicial || abriu
  const n = divergencias.length
  const liberados = divergencias.filter((d) => liberar.has(d.cnpj)).length
  return (
    <div className="grid gap-2.5 rounded-lg border border-erro/30 bg-erro/5 p-3">
      <p className="flex gap-2 text-[13px] leading-relaxed text-erro">
        <ShieldAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          {pacote
            ? `${n} ${n === 1 ? "fundo não bate" : "fundos não batem"} com a CVM ou o Monday — o pacote só sai com eles resolvidos ou liberados.`
            : `${n} ${n === 1 ? "fundo fica" : "fundos ficam"} de fora: não ${n === 1 ? "bate" : "batem"} com a CVM ou o Monday.`}
          {liberados > 0 && <span className="text-foreground"> {liberados} liberado{liberados > 1 ? "s" : ""}.</span>}
        </span>
      </p>
      {!aberto ? (
        <button type="button" onClick={() => setAberto(true)} className="w-fit pl-6 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
          Liberar algum mesmo assim…
        </button>
      ) : (
        <>
          <ul className="grid max-h-56 gap-2 overflow-y-auto pr-1 pl-0.5">
            {divergencias.map((d) => (
              <li key={d.cnpj}>
                <label className="flex items-start gap-2.5 text-[13px]" title={d.motivos.join("\n")}>
                  <Checkbox
                    className="mt-0.5"
                    checked={liberar.has(d.cnpj)}
                    onCheckedChange={(v) =>
                      setLiberar((s) => {
                        const novo = new Set(s)
                        if (v) novo.add(d.cnpj)
                        else novo.delete(d.cnpj)
                        return novo
                      })
                    }
                  />
                  <span className="min-w-0">
                    <span className="font-medium">{d.fundo}</span> <span className="font-mono text-[11px] text-muted-foreground">{cnpjFormatado(d.cnpj)}</span>
                    <span className="block text-xs text-muted-foreground">{d.curto ?? d.motivos[0]}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">Marque só o que você conferiu e quer publicar assim mesmo — vale só para esta vez.</p>
        </>
      )}
    </div>
  )
}
