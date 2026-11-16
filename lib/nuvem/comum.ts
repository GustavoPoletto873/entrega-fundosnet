/*
 * Contratos do app publicado (Vercel), usados pelo navegador e pelo servidor — sem nada de Node aqui.
 *
 * No app publicado o servidor não enxerga o Drive. O navegador de quem usa o app:
 *   1. varre as pastas que a config usa e manda o retrato (só nomes) → o servidor monta painel e planos;
 *   2. executa o plano item a item: lê o PDF do Drive, manda para a rota da ação (Fundos.NET, Monday)
 *      e faz no Drive o que a resposta pede (gravar protocolo, mover para Publicados, gerar zips).
 * Caminhos são sempre relativos à pasta do trimestre, com "/".
 */
import type { StatusItem } from "../jobs"
import type { Retrato } from "../vfs"

export type { Retrato }

export type PastaParaVarrer = { rel: string; recursivo: boolean }

export type PedidoPlano = {
  tipo: "fundosnet" | "interno" | "pacote"
  adm: string
  modo: string
  filtro?: string
  limite?: number
  /** CNPJs com divergência CVM × Monday que a pessoa liberou para publicar mesmo assim */
  liberar?: string[]
  retrato: Retrato
}

/* ── Fundos.NET ── */

export type ItemPlanoFnet = {
  /** registrar = já decidido no plano (sem CNPJ, duplicado); enviar = passa pelo Fundos.NET; protocolo = publicado sem protocolo */
  acao: "registrar" | "enviar" | "protocolo"
  rel: string
  nome: string
  fundo: string
  cnpj: string | null
  status?: StatusItem
  detalhe?: string
  temProtocolo: boolean
  publicadosTemNome: boolean
  /** acrescentado ao detalhe do resultado (ex.: fundo liberado apesar da divergência, fundo em liquidação) */
  observacao?: string
}

export type PlanoFnet = {
  tipo: "fundosnet"
  pastas: { publicados: string | null; protocolos: string | null }
  /** nome padrão do protocolo por CNPJ */
  nomesProtocolo: Record<string, string>
  pausaEntreEnviosMs: number
  /** avisos gerais do plano (vão para o log) */
  avisos?: string[]
  itens: ItemPlanoFnet[]
}

/** Pedido de um item à rota /api/nuvem/fundosnet (o PDF vai junto, quando é preciso preencher o formulário). */
export type PedidoItemFnet = {
  adm: string
  modo: "simular" | "enviar" | "organizar"
  acao: "enviar" | "protocolo"
  nome: string
  fundo: string
  cnpj: string
  tamanho: number
  organizarJaEnviados?: boolean
  temProtocolo: boolean
  publicadosTemNome: boolean
}

export type RespostaItemFnet = {
  status: StatusItem
  detalhe: string
  mover: boolean
  /** protocolo gerado agora, em base64 */
  protocolo?: { base64: string; ext: ".pdf" | ".png" }
  logs: string[]
}

/* ── quadro interno ── */

export type TarefaInternoNuvem = { coluna: string; rel: string; nome: string; rotulo: "protocolo" | "relatório" }

export type ItemPlanoInternoNuvem = {
  arquivo: string
  fundo: string
  cnpj: string | null
  status?: StatusItem
  detalhe?: string
  itemId?: string
  itemNome?: string
  tarefas: TarefaInternoNuvem[]
  jaTinha: string[]
}

export type PlanoInternoNuvem = { tipo: "interno"; quadro: string; grupo: string; boardId: number; itensQuadro: number; itens: ItemPlanoInternoNuvem[] }

/** Status final de um item do quadro interno depois de anexar (ou simular) as tarefas. */
export function fecharItemInterno(
  modo: "simular" | "enviar",
  it: { itemNome?: string; jaTinha: string[] },
  feitos: string[],
  erro: string
): { status: StatusItem; detalhe: string } {
  const status: StatusItem = erro ? "ERRO" : feitos.length ? (modo === "simular" ? "PRONTO" : "ANEXADO") : "JA_ANEXADO"
  const partes = [feitos.length && `${modo === "simular" ? "anexaria" : "anexado"}: ${feitos.join("; ")}`, it.jaTinha.length && `já tinha: ${it.jaTinha.join("; ")}`, erro]
  return { status, detalhe: `item "${it.itemNome}" — ${partes.filter(Boolean).join(" · ")}` }
}

/* ── pacote ── */

export type EntradaPacoteNuvem = { rel: string; nome: string; cnpj: string | null; fundo: string }

export type PlanoPacote = {
  tipo: "pacote"
  /** pasta do pacote (ex.: "ID/_Pacote 3T2026") */
  pasta: string
  subpastas: { relatorios: string; nix: string; protocolos: string }
  relatorios: EntradaPacoteNuvem[]
  nix: EntradaPacoteNuvem[]
  protocolos: EntradaPacoteNuvem[]
  bloqueios: string[]
  problemas: { arquivo: string; fundo: string; cnpj: string | null; detalhe: string; tipo: "SEM_CNPJ" | "DUPLICADO" | "SEM_PROTOCOLO" | "DIVERGENTE" }[]
  zips: { nome: string; linha: string; entradas: { rel: string; nomeNoZip: string }[] }[]
  board: string
}

export type Plano = PlanoFnet | PlanoInternoNuvem | PlanoPacote

/* ── uploads ── */

/** Acima disso o arquivo não cabe no corpo de uma requisição da Vercel (4,5 MB) e vai pelo Vercel Blob. */
export const LIMITE_CORPO_BYTES = 4 * 1024 * 1024

/** Base64 → bytes (navegador e Node). */
export function base64ParaBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}
