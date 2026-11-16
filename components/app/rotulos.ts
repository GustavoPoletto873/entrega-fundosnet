import type { JobStatus, StatusItem } from "@/lib/jobs"
import type { AdmPainel, TipoExecucao } from "@/lib/servico"

/** Quantos PDFs cada tipo de execução tem para processar (Monday lê de Publicados para quem entrega na CVM). */
export function pdfsPara(adm: AdmPainel, tipo: TipoExecucao) {
  if (tipo === "monday") return adm.monday?.pdfs ?? 0
  if (tipo === "pacote") return (adm.pacote?.relatorios ?? 0) + (adm.pacote?.nix ?? 0)
  if (tipo === "interno") return adm.coberturaProtocolos?.publicados ?? adm.totalAEnviar
  return adm.totalAEnviar
}

/**
 * "a enviar" de verdade: tira os que o Fundos.NET já mostra como entregues (mesmo que o PDF siga na pasta)
 * e os sem CNPJ no nome — esses não têm como ser enviados e aparecem como pendência.
 */
export function pendentesReais(adm: AdmPainel) {
  return Math.max(0, adm.totalAEnviar - (adm.fnet?.entregues.length ?? 0) - adm.semCnpj)
}

/** "há 12 s" / "há 3 min", relativo a um instante de referência (não usa o relógio no render). */
export function haQuanto(iso: string | undefined, agoraIso: string) {
  if (!iso) return null
  const s = Math.max(0, Math.round((new Date(agoraIso).getTime() - new Date(iso).getTime()) / 1000))
  return s < 60 ? `há ${s} s` : s < 3600 ? `há ${Math.floor(s / 60)} min` : `há ${Math.floor(s / 3600)} h`
}

/** "13/11 12:11" a partir de "13/11/2026 12:11" (formato do Fundos.NET) */
export function dataCurtaFnet(s: string) {
  const m = s.match(/^(\d\d\/\d\d)\/\d{4} (\d\d:\d\d)/)
  return m ? `${m[1]} ${m[2]}` : s
}

export type Tom = "ok" | "pronto" | "neutro" | "aviso" | "erro" | "andamento"

export const TOM_CLASSES: Record<Tom, string> = {
  ok: "border-ok/30 bg-ok/10 text-ok",
  pronto: "border-info/30 bg-info/10 text-info",
  andamento: "border-info/30 bg-info/10 text-info",
  neutro: "border-border bg-muted/60 text-muted-foreground",
  aviso: "border-aviso/30 bg-aviso/10 text-aviso",
  erro: "border-erro/35 bg-erro/10 text-erro",
}

export const STATUS_ITEM: Record<StatusItem, { rotulo: string; tom: Tom; ajuda: string }> = {
  ENVIADO: { rotulo: "Enviado", tom: "ok", ajuda: "Entregue no Fundos.NET e confirmado em Documentos Enviados" },
  ANEXADO: { rotulo: "Anexado", tom: "ok", ajuda: "Arquivo anexado no item do Monday" },
  EMAIL: { rotulo: "E-mail", tom: "ok", ajuda: "Incluído em e-mail (rascunho ou enviado)" },
  PRONTO: { rotulo: "Pronto", tom: "pronto", ajuda: "Simulação ok — seria enviado/anexado" },
  JA_ENVIADO: { rotulo: "Já enviado", tom: "neutro", ajuda: "O Fundos.NET já tem entrega dessa data de referência" },
  JA_ANEXADO: { rotulo: "Já anexado", tom: "neutro", ajuda: "O item do Monday já tem este arquivo" },
  DUPLICADO: { rotulo: "Duplicado", tom: "aviso", ajuda: "Mesmo CNPJ em dois PDFs ou dois itens — deixe só o correto" },
  SEM_CNPJ: { rotulo: "Sem CNPJ", tom: "aviso", ajuda: "Nome do arquivo sem CNPJ de 14 dígitos" },
  SEM_ITEM: { rotulo: "Sem item", tom: "aviso", ajuda: "Nenhum item do Monday com esse CNPJ no grupo do trimestre" },
  FUNDO_NAO_ENCONTRADO: { rotulo: "Fundo não encontrado", tom: "aviso", ajuda: "A conta do Fundos.NET não enxerga esse CNPJ" },
  SEM_PROTOCOLO: { rotulo: "Sem protocolo", tom: "aviso", ajuda: "Publicado sem protocolo na pasta — rode Organizar no Fundos.NET" },
  DIVERGENTE: {
    rotulo: "Divergente",
    tom: "erro",
    ajuda: "Na CVM o fundo é de outro administrador/gestor, ou no Monday é de outro cliente — não foi publicado. Resolva ou libere o fundo na execução.",
  },
  ERRO: { rotulo: "Erro", tom: "erro", ajuda: "Veja o detalhe e o log" },
}

/** ordem de exibição nos filtros: problemas primeiro */
export const ORDEM_STATUS: StatusItem[] = [
  "ERRO",
  "DIVERGENTE",
  "DUPLICADO",
  "SEM_CNPJ",
  "SEM_ITEM",
  "FUNDO_NAO_ENCONTRADO",
  "SEM_PROTOCOLO",
  "PRONTO",
  "ENVIADO",
  "ANEXADO",
  "EMAIL",
  "JA_ENVIADO",
  "JA_ANEXADO",
]

export const STATUS_JOB: Record<JobStatus, { rotulo: string; tom: Tom }> = {
  rodando: { rotulo: "Em andamento", tom: "andamento" },
  concluido: { rotulo: "Concluída", tom: "ok" },
  erro: { rotulo: "Falhou", tom: "erro" },
  cancelado: { rotulo: "Cancelada", tom: "neutro" },
}

export const TIPO_ROTULO: Record<TipoExecucao, string> = {
  fundosnet: "Fundos.NET",
  interno: "Quadro interno",
  pacote: "Pacote EXT",
  monday: "Monday (por fundo)",
  email: "E-mail",
}

export function rotuloModo(modo: string) {
  const [m, formato] = modo.split("-")
  const base: Record<string, string> = { simular: "Simulação", enviar: "Envio real", rascunho: "Rascunho", exibir: "Exibir", organizar: "Organizar" }
  const f = formato === "zip" ? " · zip" : formato === "fundo" ? " · por fundo" : ""
  return (base[m] ?? m) + f
}

export function ehEnvioReal(modo: string) {
  return modo.startsWith("enviar")
}

export function formatarCnpj(c?: string | null) {
  if (!c) return "—"
  const d = c.replace(/\D/g, "").padStart(14, "0")
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
}

export function formatarQuando(iso?: string) {
  if (!iso) return "—"
  const d = new Date(iso)
  return d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
}

/** Sem `fim`, só faz sentido contar até agora se ainda estiver rodando. */
export function duracao(inicio: string, fim?: string, rodando = true) {
  if (!fim && !rodando) return "—"
  const s = Math.max(0, Math.round(((fim ? new Date(fim) : new Date()).getTime() - new Date(inicio).getTime()) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}min ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}min`
}

/** "178 já anexados · 35 duplicados" — resumo curto de uma execução */
export function resumoContagem(contagem: Partial<Record<StatusItem, number>>, max = 3) {
  return ORDEM_STATUS.filter((s) => contagem[s])
    .slice(0, max)
    .map((s) => `${contagem[s]} ${STATUS_ITEM[s].rotulo.toLowerCase()}`)
    .join(" · ")
}
