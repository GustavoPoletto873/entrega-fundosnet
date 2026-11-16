import type { AdmPainel, Painel, TipoExecucao } from "@/lib/servico"
import type { JobResumo } from "@/lib/jobs"
import { pendentesReais } from "./rotulos"

/**
 * Regras de UX do painel: em que etapa do fluxo cada administradora está e qual é a próxima ação.
 * Fluxo: Envio CVM → Protocolos → Quadro interno → Pacote EXT (→ E-mail).
 */

export type EstadoEtapa = "feito" | "acao" | "aviso" | "bloqueado" | "erro" | "vazio" | "rodando" | "carregando"

export type Etapa = {
  id: TipoExecucao | "protocolos"
  titulo: string
  estado: EstadoEtapa
  resumo: string
  /** medidor opcional (ex.: 256 de 305 com protocolo) */
  medidor?: { valor: number; total: number }
}

export type ProximaAcao =
  | { tipo: "executar"; canal: TipoExecucao; modo: string; rotulo: string }
  | { tipo: "pendencias"; rotulo: string }
  | { tipo: "ver"; href: string; rotulo: string }
  /** algo que só dá para resolver fora da ferramenta (ex.: criar o grupo do trimestre no board) */
  | { tipo: "manual"; rotulo: string; ajuda: string }
  | { tipo: "nada"; rotulo: string }

export function jobRodando(adm: AdmPainel, painel: Painel): JobResumo | undefined {
  return painel.emAndamento.find((j) => j.administradora === adm.id)
}

/** PDFs que o Fundos.NET já mostra como entregues mas seguem na pasta de envio. */
export function entreguesNaPasta(adm: AdmPainel) {
  return adm.fnet?.entregues.length ?? 0
}

/** Fundos que a conferência CVM × Monday segura (não são publicados até resolver ou liberar). */
export function divergentes(adm: AdmPainel) {
  return adm.conferencia?.divergentes ?? []
}

/** Divergentes que ainda estão na pasta de envio (e não foram entregues por outra pessoa). */
export function divergentesAEnviar(adm: AdmPainel) {
  const entregues = new Set((adm.fnet?.entregues ?? []).map((e) => e.arquivo))
  return divergentes(adm).filter((d) => d.onde === "origem" && !entregues.has(d.arquivo))
}

/** Quantos dá para enviar à CVM agora: os pendentes menos os que a conferência segura. */
export function enviaveis(adm: AdmPainel) {
  return Math.max(0, pendentesReais(adm) - divergentesAEnviar(adm).length)
}

export function totalPendencias(adm: AdmPainel) {
  return (adm.pacote?.pendencias.length ?? 0) + divergentes(adm).length
}

function pacoteGerado(adm: AdmPainel) {
  const z = adm.monday?.pacotes
  return !!z && (z.relatorios.length > 0 || z.protocolos.length > 0)
}

/** Base do quadro interno: publicados (quem entrega na CVM) ou relatórios da pasta. */
function baseInterno(adm: AdmPainel) {
  if (adm.coberturaProtocolos) return adm.coberturaProtocolos.publicados
  return adm.pacote?.relatorios ?? adm.totalAEnviar
}

export function etapasDe(adm: AdmPainel, painel: Painel): Etapa[] {
  const rodando = jobRodando(adm, painel)
  const r = (id: TipoExecucao) => rodando?.tipo === id
  const etapas: Etapa[] = []

  if (adm.canais.includes("fundosnet")) {
    const pend = enviaveis(adm)
    const div = divergentesAEnviar(adm).length
    const naPasta = entreguesNaPasta(adm)
    const pub = adm.publicados?.pdfs ?? 0
    etapas.push(
      r("fundosnet")
        ? { id: "fundosnet", titulo: "Envio CVM", estado: "rodando", resumo: "em andamento" }
        : adm.fnet?.erro
          ? { id: "fundosnet", titulo: "Envio CVM", estado: "erro", resumo: "falha ao conferir" }
          : pend > 0
            ? { id: "fundosnet", titulo: "Envio CVM", estado: "acao", resumo: `${pend} a enviar${div ? ` · ${div} divergente${div > 1 ? "s" : ""}` : ""}` }
            : div > 0
              ? { id: "fundosnet", titulo: "Envio CVM", estado: "aviso", resumo: `${div} divergente${div > 1 ? "s" : ""} CVM × Monday` }
            : naPasta > 0
              ? { id: "fundosnet", titulo: "Envio CVM", estado: "aviso", resumo: `${naPasta} entregue(s) na pasta` }
              : adm.semCnpj > 0
                ? { id: "fundosnet", titulo: "Envio CVM", estado: "aviso", resumo: `${adm.semCnpj} sem CNPJ na pasta · ${pub} publicados` }
                : { id: "fundosnet", titulo: "Envio CVM", estado: pub ? "feito" : "vazio", resumo: pub ? `${pub} publicados` : "nada enviado" }
    )
    const c = adm.coberturaProtocolos
    if (c)
      etapas.push(
        c.faltando.length
          ? { id: "protocolos", titulo: "Protocolos", estado: "acao", resumo: `${c.faltando.length} faltando`, medidor: { valor: c.comProtocolo, total: c.publicados } }
          : {
              id: "protocolos",
              titulo: "Protocolos",
              estado: c.publicados ? "feito" : "vazio",
              resumo: c.publicados ? `${c.comProtocolo} de ${c.publicados}` : "—",
              medidor: c.publicados ? { valor: c.comProtocolo, total: c.publicados } : undefined,
            }
      )
  }

  if (adm.canais.includes("interno") && adm.interno) {
    const i = adm.interno
    const base = baseInterno(adm)
    const usaProt = adm.canais.includes("fundosnet")
    const faltaRel = Math.max(0, base - i.comRelatorio)
    const faltaProt = usaProt ? Math.max(0, base - i.comProtocolo) : 0
    const resumo = usaProt ? `${i.comProtocolo} prot. · ${i.comRelatorio} relat. de ${i.itens}` : `${i.comRelatorio} relat. de ${i.itens}`
    etapas.push(
      r("interno")
        ? { id: "interno", titulo: "Quadro interno", estado: "rodando", resumo: "anexando…" }
        : i.erro
          ? { id: "interno", titulo: "Quadro interno", estado: "erro", resumo: "falha ao ler o Monday" }
          : !i.atualizadoEm
            ? { id: "interno", titulo: "Quadro interno", estado: "carregando", resumo: "lendo o Monday…" }
            : !base
              ? { id: "interno", titulo: "Quadro interno", estado: "vazio", resumo: "sem relatórios" }
              : faltaRel || faltaProt
                ? { id: "interno", titulo: "Quadro interno", estado: "acao", resumo, medidor: { valor: Math.min(i.comRelatorio, base), total: base } }
                : { id: "interno", titulo: "Quadro interno", estado: "feito", resumo, medidor: { valor: base, total: base } }
    )
  }

  if (adm.canais.includes("pacote") && adm.pacote) {
    const p = adm.pacote
    const m = adm.monday
    const n = p.relatorios + p.nix
    etapas.push(
      r("pacote")
        ? { id: "pacote", titulo: "Pacote EXT", estado: "rodando", resumo: "gerando zips…" }
        : m && !m.grupoExiste && !m.erro
          ? { id: "pacote", titulo: "Pacote EXT", estado: "bloqueado", resumo: `sem grupo “${m.grupo}”` }
          : p.conferindo && !p.liberado
            ? { id: "pacote", titulo: "Pacote EXT", estado: "carregando", resumo: "conferindo CVM × Monday…" }
            : pacoteGerado(adm) && p.liberado
            ? { id: "pacote", titulo: "Pacote EXT", estado: "feito", resumo: "zips anexados" }
            : !n
              ? { id: "pacote", titulo: "Pacote EXT", estado: "vazio", resumo: "sem relatórios" }
              : p.liberado
                ? { id: "pacote", titulo: "Pacote EXT", estado: "acao", resumo: `pronto · ${n} relat.` }
                : { id: "pacote", titulo: "Pacote EXT", estado: "bloqueado", resumo: "aguardando pendências" }
    )
  }

  if (adm.canais.includes("email")) {
    const ultimo = adm.ultimas.find((j) => j.tipo === "email" && j.modo === "enviar" && j.status === "concluido")
    etapas.push(
      r("email")
        ? { id: "email", titulo: "E-mail", estado: "rodando", resumo: "enviando…" }
        : !painel.email.senha
          ? { id: "email", titulo: "E-mail", estado: "bloqueado", resumo: "aguardando senha" }
          : ultimo
            ? { id: "email", titulo: "E-mail", estado: "feito", resumo: "enviado" }
            : !adm.totalAEnviar
              ? { id: "email", titulo: "E-mail", estado: "vazio", resumo: "sem relatórios" }
              : { id: "email", titulo: "E-mail", estado: "acao", resumo: `${adm.totalAEnviar} PDFs` }
    )
  }
  return etapas
}

export function proximaAcao(adm: AdmPainel, painel: Painel): ProximaAcao {
  const rodando = jobRodando(adm, painel)
  if (rodando) return { tipo: "ver", href: `/execucoes/${rodando.id}`, rotulo: "Acompanhar execução" }

  if (adm.canais.includes("fundosnet")) {
    const pend = enviaveis(adm)
    if (pend > 0) return { tipo: "executar", canal: "fundosnet", modo: "enviar", rotulo: `Enviar ${pend} à CVM` }
    const organizar = entreguesNaPasta(adm) + (adm.coberturaProtocolos?.faltando.length ?? 0)
    if (organizar > 0) return { tipo: "executar", canal: "fundosnet", modo: "organizar", rotulo: `Organizar ${organizar}` }
  }

  const pend = totalPendencias(adm)
  const div = divergentes(adm).length
  if (pend > 0 && pend === div) return { tipo: "pendencias", rotulo: `Resolver ${div} divergência${div > 1 ? "s" : ""}` }
  if (pend > 0) return { tipo: "pendencias", rotulo: `Resolver ${pend} pendência${pend > 1 ? "s" : ""}` }

  const etapas = etapasDe(adm, painel)
  if (etapas.find((e) => e.id === "interno")?.estado === "acao") return { tipo: "executar", canal: "interno", modo: "enviar", rotulo: "Anexar no quadro interno" }
  if (etapas.find((e) => e.id === "pacote")?.estado === "acao") return { tipo: "executar", canal: "pacote", modo: "enviar", rotulo: "Gerar pacote" }
  if (etapas.find((e) => e.id === "email")?.estado === "acao") return { tipo: "executar", canal: "email", modo: "rascunho", rotulo: "Preparar e-mails" }

  // pacote pronto, mas o board EXT ainda não tem o grupo do trimestre: só resolve no Monday
  const m = adm.monday
  if (m && !m.grupoExiste && !m.erro && (adm.pacote?.relatorios ?? 0) + (adm.pacote?.nix ?? 0) > 0)
    return { tipo: "manual", rotulo: "Criar grupo no board", ajuda: `Crie o grupo “${m.grupo}” no ${m.board ?? "board EXT"} para liberar o pacote` }

  if (semAtividade(adm)) return { tipo: "nada", rotulo: "Sem relatórios" }
  return { tipo: "nada", rotulo: "Em dia" }
}

/** Nada na pasta, nada publicado, nada para empacotar: administradora parada neste trimestre. */
export function semAtividade(adm: AdmPainel) {
  return !adm.totalAEnviar && !(adm.publicados?.pdfs ?? 0) && !((adm.pacote?.relatorios ?? 0) + (adm.pacote?.nix ?? 0)) && !totalPendencias(adm)
}

export type Grupo = "atencao" | "emDia" | "parado"

export function grupoDe(adm: AdmPainel, painel: Painel): Grupo {
  const a = proximaAcao(adm, painel)
  if (a.tipo === "nada") return semAtividade(adm) ? "parado" : "emDia"
  return "atencao"
}

/* ── números do topo ─────────────────────────────────────────────── */

export function indicadores(painel: Painel) {
  const adms = painel.administradoras
  const fnet = adms.filter((a) => a.canais.includes("fundosnet"))
  const aEnviar = fnet.reduce((s, a) => s + enviaveis(a), 0)
  const protFaltando = fnet.reduce((s, a) => s + (a.coberturaProtocolos?.faltando.length ?? 0) + entreguesNaPasta(a), 0)
  const pendencias = adms.reduce((s, a) => s + totalPendencias(a), 0)
  const comPacote = adms.filter((a) => a.pacote && (a.pacote.relatorios + a.pacote.nix > 0))
  const prontos = comPacote.filter((a) => etapasDe(a, painel).find((e) => e.id === "pacote")?.estado === "acao").length
  const gerados = comPacote.filter((a) => etapasDe(a, painel).find((e) => e.id === "pacote")?.estado === "feito").length
  return {
    aEnviar: { valor: aEnviar, onde: fnet.filter((a) => enviaveis(a) > 0).map((a) => a.nome) },
    protFaltando: { valor: protFaltando, onde: fnet.filter((a) => (a.coberturaProtocolos?.faltando.length ?? 0) + entreguesNaPasta(a) > 0).map((a) => a.nome) },
    pendencias: { valor: pendencias, onde: adms.filter((a) => totalPendencias(a) > 0).map((a) => a.nome) },
    pacotes: { prontos, gerados, total: comPacote.length },
  }
}
