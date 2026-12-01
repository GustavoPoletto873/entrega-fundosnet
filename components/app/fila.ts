"use client"

/*
 * "Fazer tudo de uma vez": roda, um cliente depois do outro, os passos de um clique que o painel sugere
 * (anexar no quadro interno, gerar o pacote). Fica num módulo (e não no estado de um componente) para
 * continuar rodando enquanto a pessoa navega pelo app. Entregar na CVM e enviar e-mail nunca entram:
 * pedem a confirmação digitada, um a um.
 */
import type { TipoExecucao } from "@/lib/servico"
import { execucaoNuvem, iniciarExecucaoNuvem } from "./nuvem/runner"

export type ItemFila = {
  adm: string
  nome: string
  tipo: TipoExecucao
  modo: string
  rotulo: string
  estado: "esperando" | "rodando" | "ok" | "erro" | "pulado"
  jobId?: string
  erro?: string
}

type Estado = { itens: ItemFila[]; rodando: boolean; parar: boolean; simulacao: boolean }

let estado: Estado = { itens: [], rodando: false, parar: false, simulacao: false }
const ouvintes = new Set<() => void>()

function mudar(f: (e: Estado) => Estado) {
  estado = f(estado)
  ouvintes.forEach((o) => o())
}

export function ouvirFila(f: () => void) {
  ouvintes.add(f)
  return () => void ouvintes.delete(f)
}
export const estadoFila = () => estado

/** Para depois do passo atual (o que está rodando termina normalmente). */
export function pararFila() {
  mudar((e) => ({ ...e, parar: true }))
}

export function limparFila() {
  if (!estado.rodando) mudar(() => ({ itens: [], rodando: false, parar: false, simulacao: false }))
}

/** Só estes tipos entram no lote (substituíveis, sem confirmação digitada). */
export const TIPOS_LOTE: TipoExecucao[] = ["interno", "pacote"]

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function statusDe(id: string, nuvem: boolean): Promise<{ status: string; erro?: string }> {
  if (nuvem) {
    const d = execucaoNuvem(id)
    return { status: d?.resumo.status ?? "erro", erro: d?.resumo.erro }
  }
  const r = await fetch(`/api/execucoes/${encodeURIComponent(id)}`, { cache: "no-store" })
  const j = await r.json().catch(() => ({}))
  // sem resposta válida: "?" (quem chama tenta de novo); 404 = a execução sumiu
  if (!j?.resumo) return { status: r.status === 404 ? "erro" : "?", erro: j?.erro }
  return { status: j.resumo.status, erro: j.resumo.erro }
}

async function iniciar(item: ItemFila, modo: string, nuvem: boolean): Promise<string> {
  const confirmacao = modo === "enviar" ? "ENVIAR" : undefined
  if (nuvem) return iniciarExecucaoNuvem({ tipo: item.tipo as "interno" | "pacote", adm: item.adm, modo, confirmacao })
  const r = await fetch("/api/execucoes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tipo: item.tipo, adm: item.adm, modo, confirmacao }),
  })
  const j = await r.json()
  if (!r.ok) throw new Error(j.erro || `HTTP ${r.status}`)
  return j.id
}

/** Roda os passos em sequência. `simular` roda tudo em simulação (nada é anexado). */
export async function rodarFila(itens: Omit<ItemFila, "estado">[], o: { nuvem: boolean; simular?: boolean; aoTerminar?: () => void }) {
  if (estado.rodando) throw new Error("Já há uma fila rodando")
  if (itens.some((i) => !TIPOS_LOTE.includes(i.tipo))) throw new Error("Só anexos no Monday e pacotes entram no lote")
  mudar(() => ({ itens: itens.map((i) => ({ ...i, estado: "esperando" })), rodando: true, parar: false, simulacao: !!o.simular }))
  const marcar = (k: number, p: Partial<ItemFila>) => mudar((e) => ({ ...e, itens: e.itens.map((x, i) => (i === k ? { ...x, ...p } : x)) }))

  for (let k = 0; k < estado.itens.length; k++) {
    if (estado.parar) {
      marcar(k, { estado: "pulado" })
      continue
    }
    const item = estado.itens[k]
    marcar(k, { estado: "rodando" })
    try {
      const id = await iniciar(item, o.simular ? "simular" : item.modo, o.nuvem)
      marcar(k, { jobId: id })
      // espera terminar antes do próximo (o Monday tem limite de requisições; e um de cada vez é mais fácil de acompanhar)
      for (let falhas = 0; ; ) {
        await espera(o.nuvem ? 1500 : 2500)
        // uma consulta que falha (servidor ocupado, rede) não derruba o passo: tenta de novo algumas vezes
        const s = await statusDe(id, o.nuvem).catch(() => ({ status: "?", erro: undefined as string | undefined }))
        if (s.status === "?" && ++falhas < 8) continue
        falhas = 0
        if (s.status === "rodando") continue
        marcar(k, s.status === "concluido" ? { estado: "ok" } : { estado: "erro", erro: s.erro || (s.status === "cancelado" ? "cancelada" : "falhou") })
        break
      }
    } catch (e) {
      marcar(k, { estado: "erro", erro: e instanceof Error ? e.message : String(e) })
    }
  }
  mudar((e) => ({ ...e, rodando: false }))
  o.aoTerminar?.()
}
