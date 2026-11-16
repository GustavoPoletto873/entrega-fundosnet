"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { ShieldAlertIcon, TriangleAlertIcon } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { cn } from "@/lib/utils"
import type { AdmPainel, Painel, TipoExecucao } from "@/lib/servico"
import type { DivergenciaPainel } from "@/lib/conferencia"
import { TIPO_ROTULO, pdfsPara } from "./rotulos"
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
    { valor: "enviar", rotulo: "Anexar no quadro interno", real: true },
  ],
  pacote: [
    { valor: "simular", rotulo: "Simular" },
    { valor: "enviar", rotulo: "Gerar zips e anexar", real: true },
  ],
  monday: [
    { valor: "simular", rotulo: "Simular" },
    { valor: "enviar", rotulo: "Anexar no Monday", real: true },
  ],
  email: [
    { valor: "simular", rotulo: "Simular" },
    { valor: "rascunho", rotulo: "Gerar rascunhos" },
    { valor: "enviar", rotulo: "Enviar e-mails", real: true },
  ],
}

function Segmentado({ opcoes, valor, onChange }: { opcoes: Opcao[]; valor: string; onChange: (v: string) => void }) {
  return (
    <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5">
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

  const nuvem = !!painel?.nuvem
  const indisponivel = nuvem && !(TIPOS_NUVEM as readonly string[]).includes(tipo)
  const real = MODOS[tipo].find((m) => m.valor === modo)?.real ?? false
  const divergencias = divergenciasDa(adm, tipo, modo, filtro)
  const liberados = divergencias.filter((d) => liberar.has(d.cnpj)).map((d) => d.cnpj)
  // o pacote é um só: com divergência não liberada ele não sai (os outros canais só deixam o fundo de fora)
  const pacoteTravado = tipo === "pacote" && real && liberados.length < divergencias.length
  const podeIr = !enviando && !indisponivel && !pacoteTravado && (!real || confirmacao === "ENVIAR")

  async function executar() {
    setEnviando(true)
    try {
      if (nuvem) {
        // app publicado: o navegador orquestra (lê o Drive, chama o servidor item a item)
        const id = iniciarExecucaoNuvem({
          tipo: tipo as (typeof TIPOS_NUVEM)[number],
          adm: adm.id,
          modo,
          limite: limite ? Number(limite) : undefined,
          filtro: filtro || undefined,
          organizar: tipo === "fundosnet" && real ? organizar : undefined,
          encadearMonday: tipo === "fundosnet" && modo !== "simular" ? encadear : undefined,
          confirmacao: real ? confirmacao : undefined,
          liberar: liberados.length ? liberados : undefined,
        })
        toast.success("Execução iniciada — mantenha esta aba aberta até terminar")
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
          modo,
          formato: tipo === "monday" ? formato : undefined,
          limite: limite ? Number(limite) : undefined,
          filtro: filtro || undefined,
          visivel: tipo === "fundosnet" ? visivel : undefined,
          organizar: tipo === "fundosnet" && real ? organizar : undefined,
          encadearMonday: tipo === "fundosnet" && modo !== "simular" ? encadear : undefined,
          confirmacao: real ? confirmacao : undefined,
          liberar: liberados.length ? liberados : undefined,
        }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.erro || `HTTP ${r.status}`)
      toast.success("Execução iniciada")
      onClose()
      router.push(`/execucoes/${j.id}`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
      setEnviando(false)
    }
  }

  const consequencia: Record<TipoExecucao, string> = {
    fundosnet: `Os documentos de ${adm.nome} serão ENTREGUES à CVM/B3 (ref ${painel?.trimestre.dataReferencia}). A entrega é pública e só pode ser corrigida por reapresentação.${
      encadear && adm.canais.includes("interno") ? " Em seguida, os protocolos serão anexados no quadro interno." : ""
    }`,
    interno: `Os protocolos de ${adm.nome} serão anexados, por fundo, na coluna "Protocolos" do quadro interno (Lastro 2026), com o nome padronizado. Itens que já têm protocolo são pulados.`,
    pacote: `Serão gerados os zips padronizados de ${adm.nome} (pasta do pacote no Drive) e anexados em linhas "📦" do board "${adm.monday?.board ?? adm.monday?.boardId}" (grupo "${adm.monday?.grupo}"), que é compartilhado com a ${adm.nome}. Uma nova geração substitui o zip anterior.`,
    monday: `Os PDFs serão anexados no board "${adm.monday?.board ?? adm.monday?.boardId}" (grupo "${adm.monday?.grupo}"), que é compartilhado com a ${adm.nome}. Itens que já têm um relatório não recebem outro.`,
    email: `E-mails serão enviados de ${painel?.email.remetente} para ${adm.email?.para.join(", ") || "(ninguém configurado)"}.`,
  }

  return (
    <DialogContent className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>
          {TIPO_ROTULO[tipo]} <span className="font-serif text-lg font-normal italic text-muted-foreground">— {adm.nome}</span>
        </DialogTitle>
        <DialogDescription>
          {pdfsPara(adm, tipo)} PDF(s) {tipo === "monday" && adm.canais.includes("fundosnet") ? "em Publicados" : "nas pastas de origem"}
          {tipo === "fundosnet" && adm.coberturaProtocolos?.faltando.length ? ` · ${adm.coberturaProtocolos.faltando.length} publicado(s) sem protocolo` : ""}. Simular
          confere tudo sem entregar nada.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-5">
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

        <div className="grid grid-cols-[110px_1fr] gap-3">
          <div className="grid gap-2">
            <Label htmlFor="limite">Limite</Label>
            <Input id="limite" inputMode="numeric" placeholder="todos" value={limite} onChange={(e) => setLimite(e.target.value.replace(/\D/g, ""))} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="filtro">Filtro (nome ou CNPJ)</Label>
            <Input id="filtro" placeholder="opcional" value={filtro} onChange={(e) => setFiltro(e.target.value)} />
          </div>
        </div>

        {indisponivel && (
          <p className="rounded-lg border border-aviso/30 bg-aviso/5 p-3 text-[13px] leading-relaxed text-aviso">
            {TIPO_ROTULO[tipo]} ainda só roda no app do computador.
          </p>
        )}

        {nuvem && !indisponivel && (
          <p className="rounded-lg border border-border bg-muted/40 p-3 text-[13px] leading-relaxed text-muted-foreground">
            A execução roda nesta aba: ela lê os PDFs do Drive deste computador e grava protocolos e pacotes nele. Mantenha a aba aberta até terminar.
          </p>
        )}

        {tipo === "fundosnet" && (
          <div className="grid gap-3">
            {!nuvem && (
              <label className="flex items-center gap-2.5 text-sm">
                <Checkbox checked={visivel} onCheckedChange={(v) => setVisivel(!!v)} />
                Mostrar o navegador durante a execução
              </label>
            )}
            {real && (
              <label className="flex items-center gap-2.5 text-sm">
                <Checkbox checked={organizar} onCheckedChange={(v) => setOrganizar(!!v)} />
                Para os já entregues: baixar protocolo e mover o PDF para Publicados
              </label>
            )}
            {modo !== "simular" && adm.canais.includes("interno") && (
              <label className="flex items-start gap-2.5 text-sm">
                <Checkbox checked={encadear} onCheckedChange={(v) => setEncadear(!!v)} className="mt-0.5" />
                <span>
                  Depois, anexar os protocolos no quadro interno (Lastro 2026)
                  <span className="block text-xs text-muted-foreground">Itens que já têm protocolo são pulados.</span>
                </span>
              </label>
            )}
          </div>
        )}

        {tipo === "fundosnet" && modo === "organizar" && (
          <p className="rounded-lg border border-border bg-muted/40 p-3 text-[13px] leading-relaxed text-muted-foreground">
            Não envia nada à CVM. Faz o “Imprimir → salvar PDF → Protocolos” que hoje é manual: para cada PDF que o Fundos.NET já mostra como
            entregue (inclusive por outra pessoa), salva o protocolo oficial — se ainda não houver um — e move o PDF para Publicados. Também gera os
            protocolos que faltam para o que já está em Publicados. Os ainda não entregues ficam onde estão.
          </p>
        )}

        {divergencias.length > 0 && (
          <div className="grid gap-2.5 rounded-lg border border-erro/30 bg-erro/5 p-3">
            <p className="flex gap-2 text-[13px] leading-relaxed text-erro">
              <ShieldAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
              {divergencias.length} fundo{divergencias.length > 1 ? "s" : ""} com divergência CVM × Monday{" "}
              {tipo === "pacote" ? "— o pacote só sai quando estiverem resolvidos ou liberados" : divergencias.length > 1 ? "ficam de fora" : "fica de fora"}
            </p>
            <ul className="grid max-h-52 gap-2 overflow-y-auto pr-1">
              {divergencias.map((d) => (
                <li key={d.cnpj}>
                  <label className="flex items-start gap-2.5 text-[13px]">
                    <Checkbox
                      className="mt-0.5"
                      checked={liberar.has(d.cnpj)}
                      onCheckedChange={(v) =>
                        setLiberar((s) => {
                          const n = new Set(s)
                          if (v) n.add(d.cnpj)
                          else n.delete(d.cnpj)
                          return n
                        })
                      }
                    />
                    <span className="min-w-0">
                      <span className="font-medium">{d.fundo}</span> <span className="font-mono text-[11px] text-muted-foreground">{cnpjFormatado(d.cnpj)}</span>
                      {d.motivos.map((m) => (
                        <span key={m} className="block text-xs text-muted-foreground">
                          {m}
                        </span>
                      ))}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">
              Marque só o fundo que você conferiu e quer publicar mesmo assim{liberados.length ? ` — ${liberados.length} liberado${liberados.length > 1 ? "s" : ""}` : ""}.
            </p>
          </div>
        )}

        {real && (
          <div className="grid gap-3 rounded-lg border border-erro/30 bg-erro/5 p-3">
            <p className="flex gap-2 text-[13px] leading-relaxed text-erro">
              <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
              {consequencia[tipo]}
            </p>
            <div className="grid gap-1.5">
              <Label htmlFor="confirmacao" className="text-xs text-muted-foreground">
                Digite <span className="font-mono text-foreground">ENVIAR</span> para confirmar
              </Label>
              <Input id="confirmacao" autoComplete="off" value={confirmacao} onChange={(e) => setConfirmacao(e.target.value)} className="font-mono" />
            </div>
          </div>
        )}
      </div>

      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          Cancelar
        </Button>
        {pacoteTravado && <span className="mr-auto self-center text-xs text-erro">Resolva ou libere as divergências para gerar o pacote</span>}
        <Button onClick={executar} disabled={!podeIr} className={cn(real && "bg-erro text-black hover:bg-erro/85")}>
          {enviando ? "Iniciando…" : real ? "Confirmar envio" : modo === "rascunho" ? "Gerar rascunhos" : modo === "organizar" ? "Organizar" : "Simular"}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}
