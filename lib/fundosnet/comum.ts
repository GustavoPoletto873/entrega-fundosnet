/** Peças compartilhadas pelo cliente com navegador (envio) e pela consulta HTTP (situação em tempo real). */

export const FNET_BASE = "https://fnet.bmfbovespa.com.br/fnet"

/** Linha de "Documentos Enviados" (POST /documentosenviados/buscarDados). */
export type Entrega = {
  idDocumento: number
  denominacaoSocial: string
  categoriaDescricao: string
  tipoDescricao: string
  especieDocumento: string
  dataReferencia: string
  dataEntrega: string
  versaoDocumento: number
  situacaoDocumento: string
  descricaoSituacaoDocumento: string
}

/** Normaliza CNPJ para 14 dígitos. */
export function soDigitos(s: string) {
  return s.replace(/\D/g, "")
}

export function formatarCnpj(cnpj: string) {
  const d = soDigitos(cnpj).padStart(14, "0")
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
}

/** Primeiro dia do mês de referência: corta o histórico antigo e evita truncar fundos com muitos documentos. */
export function inicioJanela(dataReferencia: string) {
  const [mm, aaaa] = dataReferencia.split("/")
  return `01/${mm}/${aaaa}`
}

/** Parâmetros do POST buscarDados, no mesmo formato que a tabela da página envia. */
export function paramsBusca(cnpj: string, dataReferencia: string): Record<string, string> {
  return {
    d: "1",
    s: "0",
    l: "500",
    "o[0][dataEntrega]": "desc",
    idCategoriaDocumento: "0",
    idTipoDocumento: "0",
    idEspecieDocumento: "0",
    situacaoDocumento: "Ativo",
    cnpjFundo: formatarCnpj(cnpj),
    dataInicial: inicioJanela(dataReferencia),
  }
}

export class SessaoExpirada extends Error {
  constructor() {
    super("Sessão do Fundos.NET expirada")
  }
}

/** Valida a resposta: JSON, sem truncamento e só um fundo (salvaguarda caso o filtro por CNPJ deixe de valer). */
export function lerResposta(cnpj: string, txt: string): Entrega[] {
  let json: { data?: Entrega[]; recordsFiltered?: number }
  try {
    json = JSON.parse(txt)
  } catch {
    throw new SessaoExpirada()
  }
  const data = json.data ?? []
  if (json.recordsFiltered !== undefined && json.recordsFiltered > data.length)
    throw new Error(`Consulta de ${formatarCnpj(cnpj)} veio truncada (${data.length} de ${json.recordsFiltered})`)
  const nomes = new Set(data.map((e) => e.denominacaoSocial.replace(/\s+/g, " ").trim().toUpperCase()))
  if (nomes.size > 3) throw new Error(`Consulta por CNPJ ${formatarCnpj(cnpj)} trouxe ${nomes.size} fundos diferentes — filtro do Fundos.NET mudou; abortando por segurança`)
  return data
}

/** Acha a entrega do tipo/data de referência numa lista de Documentos Enviados. */
export function acharEntrega(lista: Entrega[], tipo: RegExp, dataReferencia: string) {
  return lista.find((e) => tipo.test(e.tipoDescricao.trim()) && e.dataReferencia === dataReferencia) ?? null
}
