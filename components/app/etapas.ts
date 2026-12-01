import type { AdmPainel, Painel, TipoExecucao } from "@/lib/servico"
import type { JobResumo } from "@/lib/jobs"
import type { DivergenciaPainel, TipoDivergencia } from "@/lib/conferencia"
import { TIPO_ROTULO, pendentesReais } from "./rotulos"

/**
 * Regras de UX do painel, no jeito "me diga o que fazer":
 *   - cada administradora tem no máximo UM próximo passo automático (um botão);
 *   - o que só uma pessoa resolve (PDF repetido, fundo que não bate com a CVM…) vira "para conferir",
 *     agrupado pelo que fazer, e não segura o passo automático que já dá para rodar.
 * Fluxo: Envio CVM → Protocolos → Quadro interno → Pacote EXT (→ E-mail).
 */

export type EstadoEtapa = "feito" | "acao" | "aviso" | "bloqueado" | "erro" | "vazio" | "rodando" | "carregando"

/** Um botão que roda algo (abre a confirmação no modo indicado). */
export type Comando = { canal: TipoExecucao; modo: string; rotulo: string }

export type Etapa = {
  id: TipoExecucao | "protocolos" | "relatorios"
  titulo: string
  estado: EstadoEtapa
  /** frase curta, em português de gente ("faltam 305 relatórios") */
  resumo: string
  medidor?: { valor: number; total: number }
  /** o que resolve esta etapa com um clique */
  comando?: Comando
  /** relatórios achados fora da pasta certa: um clique copia */
  copiar?: number
}

export type Passo =
  | (Comando & { tipo: "executar"; frase: string })
  | { tipo: "ver"; href: string; rotulo: string; frase: string; progresso: { valor: number; total: number } }
  /** só dá para resolver fora do app (ex.: criar o grupo do trimestre no board) */
  | { tipo: "manual"; rotulo: string; frase: string; copiar?: string }
  /** relatórios achados em outra pasta (rascunho revisado, subpasta esquecida): copiar para a pasta certa */
  | { tipo: "copiar"; rotulo: string; frase: string; n: number }
  /** ainda lendo o Monday ou a CVM: não dá para dizer se está em dia */
  | { tipo: "carregando"; frase: string }
  | { tipo: "nada"; frase: string }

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
  // um por arquivo: o mesmo CNPJ divergente em dois PDFs segura os dois
  return Math.max(0, pendentesReais(adm) - divergentesAEnviar(adm).length)
}

/** Já entregues sem protocolo salvo + entregues que ainda estão na pasta: o "Organizar" resolve sozinho. */
export function aOrganizar(adm: AdmPainel) {
  return entreguesNaPasta(adm) + (adm.coberturaProtocolos?.faltando.length ?? 0)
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

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

/** Monday × pasta: relatórios achados fora do lugar, os que nem existem ainda e os de outro administrador. */
export function cobertura(adm: AdmPainel) {
  const f = adm.cobertura?.faltando ?? []
  return {
    achados: f.filter((x) => x.situacao === "achado"),
    sem: f.filter((x) => x.situacao === "sem-relatorio"),
    outros: f.filter((x) => x.situacao === "outro"),
  }
}

function fraseCopiar(adm: AdmPainel) {
  const { achados } = cobertura(adm)
  const n = achados.length
  if (achados.every((a) => a.para === "publicados")) return `${plural(n, "relatório entregue está", "relatórios entregues estão")} fora de Publicados`
  if (achados.every((a) => a.para === "envio")) return `${plural(n, "relatório pronto está", "relatórios prontos estão")} fora da pasta de envio`
  return `${plural(n, "relatório está", "relatórios estão")} fora da pasta certa`
}

export function etapasDe(adm: AdmPainel, painel: Painel): Etapa[] {
  const rodando = jobRodando(adm, painel)
  const r = (id: TipoExecucao) => rodando?.tipo === id
  const etapas: Etapa[] = []
  const conferir = contarProblemas(adm)

  // Monday × pasta: cada fundo do quadro interno tem relatório onde o app lê?
  if (adm.cobertura && adm.cobertura.itens) {
    const { achados, sem, outros } = cobertura(adm)
    const devidos = adm.cobertura.itens - outros.length
    const prontos = adm.cobertura.comRelatorio
    etapas.push(
      achados.length
        ? { id: "relatorios", titulo: "Relatórios", estado: "acao", resumo: `${plural(achados.length, "fora da pasta certa", "fora da pasta certa")}`, copiar: achados.length }
        : sem.length
          ? { id: "relatorios", titulo: "Relatórios", estado: prontos ? "aviso" : "vazio", resumo: `${prontos} de ${devidos} prontos`, medidor: { valor: prontos, total: devidos } }
          : { id: "relatorios", titulo: "Relatórios", estado: "feito", resumo: `os ${prontos} do Monday` }
    )
  }

  if (adm.canais.includes("fundosnet")) {
    const pend = enviaveis(adm)
    const naPasta = entreguesNaPasta(adm)
    const pub = adm.publicados?.pdfs ?? 0
    const t = "Envio à CVM"
    etapas.push(
      r("fundosnet")
        ? { id: "fundosnet", titulo: t, estado: "rodando", resumo: "em andamento…" }
        : adm.senhaRecusada
          ? { id: "fundosnet", titulo: t, estado: "erro", resumo: "senha do Fundos.NET recusada" }
          : adm.fnet?.erro
          ? { id: "fundosnet", titulo: t, estado: "erro", resumo: "não deu para conferir o Fundos.NET" }
          : pend > 0
            ? { id: "fundosnet", titulo: t, estado: "acao", resumo: `${plural(pend, "relatório pronto", "relatórios prontos")} para enviar`, comando: { canal: "fundosnet", modo: "enviar", rotulo: "Enviar" } }
            : naPasta > 0
              ? { id: "fundosnet", titulo: t, estado: "aviso", resumo: `${plural(naPasta, "já entregue continua", "já entregues continuam")} na pasta`, comando: { canal: "fundosnet", modo: "organizar", rotulo: "Organizar" } }
              : { id: "fundosnet", titulo: t, estado: pub ? "feito" : "vazio", resumo: pub ? `${plural(pub, "relatório enviado", "relatórios enviados")}` : "nada enviado ainda" }
    )
    const c = adm.coberturaProtocolos
    if (c)
      etapas.push(
        c.faltando.length
          ? {
              id: "protocolos",
              titulo: "Protocolos",
              estado: "acao",
              resumo: `${plural(c.faltando.length, "protocolo falta", "protocolos faltam")} salvar`,
              medidor: { valor: c.comProtocolo, total: c.publicados },
              comando: { canal: "fundosnet", modo: "organizar", rotulo: "Organizar" },
            }
          : { id: "protocolos", titulo: "Protocolos", estado: c.publicados ? "feito" : "vazio", resumo: c.publicados ? "todos salvos" : "—" }
      )
  }

  if (adm.canais.includes("interno") && adm.interno) {
    const i = adm.interno
    const base = baseInterno(adm)
    const usaProt = adm.canais.includes("fundosnet")
    const faltaRel = Math.max(0, base - i.comRelatorio)
    const faltaProt = usaProt ? Math.max(0, base - i.comProtocolo) : 0
    const t = "Quadro interno"
    const falta = [faltaRel && plural(faltaRel, "relatório", "relatórios"), faltaProt && plural(faltaProt, "protocolo", "protocolos")].filter(Boolean).join(" e ")
    etapas.push(
      r("interno")
        ? { id: "interno", titulo: t, estado: "rodando", resumo: "anexando…" }
        : i.erro && !i.atualizadoEm
          ? { id: "interno", titulo: t, estado: "erro", resumo: "não deu para ler o Monday" }
          : !i.atualizadoEm
            ? { id: "interno", titulo: t, estado: "carregando", resumo: "lendo o Monday…" }
            : !base
              ? { id: "interno", titulo: t, estado: "vazio", resumo: "sem relatórios" }
              : falta
                ? {
                    id: "interno",
                    titulo: t,
                    estado: "acao",
                    resumo: `faltam ${falta}`,
                    medidor: { valor: Math.min(i.comRelatorio, base), total: base },
                    comando: { canal: "interno", modo: "enviar", rotulo: "Anexar" },
                  }
                : { id: "interno", titulo: t, estado: "feito", resumo: "tudo anexado" }
    )
  }

  if (adm.canais.includes("pacote") && adm.pacote) {
    const p = adm.pacote
    const m = adm.monday
    const n = p.relatorios + p.nix
    const t = "Pacote EXT"
    // o pacote é um só por trimestre: não sugere gerar enquanto faltam relatórios de fundos do Monday
    const { achados: foraDoLugar, sem: semRelatorio } = cobertura(adm)
    const incompleto = foraDoLugar.length
      ? `espera copiar ${plural(foraDoLugar.length, "relatório", "relatórios")}`
      : semRelatorio.length
        ? `espera ${plural(semRelatorio.length, "relatório", "relatórios")} do Monday`
        : null
    etapas.push(
      r("pacote")
        ? { id: "pacote", titulo: t, estado: "rodando", resumo: "gerando os zips…" }
        : m && !m.grupoExiste && !m.erro
          ? { id: "pacote", titulo: t, estado: "bloqueado", resumo: `falta o grupo “${m.grupo}” no board` }
          : p.conferindo && !p.liberado
            ? { id: "pacote", titulo: t, estado: "carregando", resumo: "conferindo CVM × Monday…" }
            : pacoteGerado(adm) && p.liberado
              ? { id: "pacote", titulo: t, estado: "feito", resumo: "zips anexados" }
              : !n
                ? { id: "pacote", titulo: t, estado: "vazio", resumo: "sem relatórios" }
                : p.liberado && incompleto
                  ? { id: "pacote", titulo: t, estado: "bloqueado", resumo: incompleto }
                  : p.liberado
                  ? { id: "pacote", titulo: t, estado: "acao", resumo: `pronto (${plural(n, "relatório", "relatórios")})`, comando: { canal: "pacote", modo: "enviar", rotulo: "Gerar" } }
                  : { id: "pacote", titulo: t, estado: "bloqueado", resumo: esperaDoPacote(adm, conferir) }
    )
  }

  if (adm.canais.includes("email")) {
    const ultimo = adm.ultimas.find((j) => j.tipo === "email" && j.modo === "enviar" && j.status === "concluido")
    const t = "E-mail"
    etapas.push(
      r("email")
        ? { id: "email", titulo: t, estado: "rodando", resumo: "enviando…" }
        : !painel.email.senha
          ? { id: "email", titulo: t, estado: "bloqueado", resumo: "falta a senha do e-mail" }
          : ultimo
            ? { id: "email", titulo: t, estado: "feito", resumo: "enviado" }
            : !adm.totalAEnviar
              ? { id: "email", titulo: t, estado: "vazio", resumo: "sem relatórios" }
              : { id: "email", titulo: t, estado: "acao", resumo: `${plural(adm.totalAEnviar, "PDF", "PDFs")} para mandar`, comando: { canal: "email", modo: "rascunho", rotulo: "Preparar" } }
    )
  }
  return etapas
}

/** Por que o pacote ainda não sai, numa frase. */
function esperaDoPacote(adm: AdmPainel, conferir: number) {
  const b = adm.pacote?.bloqueios ?? []
  if (b.some((x) => /a enviar/.test(x))) return "espera o envio à CVM"
  if (b.some((x) => /sem protocolo/.test(x))) return "espera os protocolos"
  if (conferir) return `espera ${plural(conferir, "item", "itens")} para conferir`
  if (b.some((x) => /Sem a conferência/.test(x))) return "sem a conferência CVM × Monday"
  return b[0]?.toLowerCase() ?? "aguardando"
}

/**
 * O próximo passo que o app faz sozinho (um botão). Problemas para conferir não seguram este passo:
 * aparecem à parte, porque só uma pessoa resolve.
 */
export function proximoPasso(adm: AdmPainel, painel: Painel): Passo {
  const rodando = jobRodando(adm, painel)
  if (rodando)
    return {
      tipo: "ver",
      href: `/execucoes/${rodando.id}`,
      rotulo: "Acompanhar",
      frase: `${TIPO_ROTULO[rodando.tipo as TipoExecucao] ?? rodando.tipo}: rodando agora`,
      progresso: { valor: rodando.processados, total: rodando.total },
    }

  if (adm.canais.includes("fundosnet")) {
    const pend = enviaveis(adm)
    // senha recusada: enviar ou organizar falharia (e insistir pode bloquear a conta compartilhada). Copiar para a
    // pasta de envio também espera: com PDF a enviar, o painel passaria a consultar o Fundos.NET com a senha errada
    const aEnviar = pend + cobertura(adm).achados.filter((a) => a.para === "envio").length
    if (adm.senhaRecusada && (aEnviar > 0 || aOrganizar(adm) > 0))
      return {
        tipo: "manual",
        rotulo: "Senha do Fundos.NET",
        frase: `Senha do Fundos.NET recusada — atualize para ${aEnviar ? `enviar ${plural(aEnviar, "relatório", "relatórios")}` : "organizar"}`,
      }
  }

  // relatório achado fora da pasta: copiar vem antes de enviar/anexar (senão eles saem sem esse fundo)
  const n = cobertura(adm).achados.length
  if (n) return { tipo: "copiar", rotulo: `Copiar ${plural(n, "relatório", "relatórios")}`, frase: fraseCopiar(adm), n }

  if (adm.canais.includes("fundosnet")) {
    const pend = enviaveis(adm)
    if (pend > 0) return { tipo: "executar", canal: "fundosnet", modo: "enviar", rotulo: "Enviar à CVM", frase: `${plural(pend, "relatório pronto", "relatórios prontos")} para enviar à CVM` }
    const org = aOrganizar(adm)
    if (org > 0)
      return { tipo: "executar", canal: "fundosnet", modo: "organizar", rotulo: "Organizar", frase: `${plural(org, "entregue precisa", "entregues precisam")} do protocolo salvo` }
  }

  const etapas = etapasDe(adm, painel)
  const e = (id: Etapa["id"]) => etapas.find((x) => x.id === id)
  const interno = e("interno")
  if (interno?.estado === "acao") return { tipo: "executar", canal: "interno", modo: "enviar", rotulo: "Anexar no Monday", frase: `No quadro interno ${interno.resumo}` }
  const pacote = e("pacote")
  if (pacote?.estado === "acao") return { tipo: "executar", canal: "pacote", modo: "enviar", rotulo: "Gerar pacote", frase: `Pacote ${pacote.resumo}` }
  const email = e("email")
  if (email?.estado === "acao") return { tipo: "executar", canal: "email", modo: "rascunho", rotulo: "Preparar e-mails", frase: `E-mail: ${email.resumo}` }

  // pacote pronto, mas o board EXT ainda não tem o grupo do trimestre: só resolve no Monday
  const m = adm.monday
  if (m && !m.grupoExiste && !m.erro && (adm.pacote?.relatorios ?? 0) + (adm.pacote?.nix ?? 0) > 0)
    return { tipo: "manual", rotulo: "Copiar nome do grupo", frase: `Crie o grupo “${m.grupo}” no ${m.board ?? "board EXT"}`, copiar: m.grupo }

  const lendo = etapas.find((x) => x.estado === "carregando")
  if (lendo || adm.conferencia?.estado === "carregando") return { tipo: "carregando", frase: lendo ? `${lendo.titulo}: ${lendo.resumo}` : "Conferindo CVM × Monday…" }
  if (semAtividade(adm)) return { tipo: "nada", frase: "Sem relatórios neste trimestre" }
  const travada = etapas.find((x) => x.estado === "bloqueado" || x.estado === "erro" || x.estado === "carregando")
  if (travada) return { tipo: "nada", frase: `${travada.titulo}: ${travada.resumo}` }
  return { tipo: "nada", frase: "Tudo entregue" }
}

/* ── para conferir (só uma pessoa resolve) ───────────────────────── */

export type ItemProblema = {
  chave: string
  titulo: string
  /** uma linha: o porquê ou o que fazer com este item */
  detalhe?: string
  cnpj?: string
  arquivos: string[]
  /** explicação completa (ao passar o mouse) */
  completo?: string
  nota?: string
  /** o problema se resolve tirando o PDF de onde está: o botão "Mover" */
  mover?: MoverItem
}

/** certa = a pasta certa de cada arquivo · fora/substituidos = subpasta ao lado do arquivo (o app não lê) */
export type DestinoMover = "certa" | "fora" | "substituidos"

export type ArquivoMover = {
  /** relativo à pasta do trimestre, com "/" */
  caminho: string
  /** a pasta certa, quando o app sabe (fundo de outro cliente, relatório achado fora da pasta) */
  certa?: { caminho: string; rotulo: string; aviso?: string; conflito?: boolean }
}

export type MoverItem = {
  arquivos: ArquivoMover[]
  /** a opção já marcada ao abrir */
  padrao: DestinoMover
  /** false = a pessoa escolhe quais (ex.: dois PDFs do mesmo fundo — só a versão antiga sai) */
  marcados: boolean
}

export const SUBPASTA_MOVER: Record<Exclude<DestinoMover, "certa">, string> = { fora: "_fora da entrega", substituidos: "_substituídos" }

export type GrupoProblema = {
  id: string
  titulo: string
  /** o que fazer, numa frase */
  dica: string
  /** info = só para saber (não conta como "para conferir") */
  tom: "erro" | "aviso" | "info"
  itens: ItemProblema[]
}

const DIVERGENCIA: Record<TipoDivergencia, { titulo: string; dica: (adm: AdmPainel) => string }> = {
  pasta: { titulo: "Na pasta errada", dica: () => "Pela CVM, são de outro cliente nosso. “Mover” leva o PDF para a pasta certa (ou a que você escolher)." },
  outro: {
    titulo: "Não são deste cliente na CVM",
    dica: (adm) => `A CVM mostra outro ${adm.conferencia?.regra?.split(" ")[0] ?? "administrador"}. Confira com o cliente; se não forem da ${adm.nome}, tire da pasta.`,
  },
  cancelado: { titulo: "Cancelados na CVM", dica: () => "Encerrados antes da data-base: em geral não há informe a entregar. Tire o PDF da pasta." },
  cnpj: { titulo: "CNPJ que não existe", dica: () => "A CVM não conhece este CNPJ. Corrija o nome do arquivo." },
  monday: {
    titulo: "Faltando no Monday",
    dica: (adm) => `Crie o item no quadro interno (grupo do trimestre) com Cliente ${adm.nome}, ou corrija o Cliente.`,
  },
}

const ORDEM_DIV: TipoDivergencia[] = ["pasta", "outro", "cancelado", "cnpj", "monday"]

/** Tudo o que precisa de uma pessoa, agrupado pelo que fazer. Cada item é uma decisão (um fundo ou um arquivo). */
export function problemasDe(adm: AdmPainel): GrupoProblema[] {
  const grupos: GrupoProblema[] = []

  // 1) CVM × Monday: um item por fundo (o mesmo CNPJ pode estar no relatório e no NIX)
  const porCnpj = new Map<string, DivergenciaPainel[]>()
  for (const d of divergentes(adm)) porCnpj.set(d.cnpj, [...(porCnpj.get(d.cnpj) ?? []), d])
  const porTipo = new Map<TipoDivergencia, ItemProblema[]>()
  for (const [cnpj, ds] of porCnpj) {
    const d = ds[0]
    const tipo = d.tipo ?? "outro"
    const publicado = ds.some((x) => x.onde === "publicados")
    // de outro cliente nosso: vai para a pasta dele (se ele já tem o relatório, este sobra: sai da entrega);
    // cancelado / de quem não atendemos: sai da entrega. CNPJ inexistente e Monday se resolvem de outro jeito.
    const comCaminho = ds.filter((x) => x.caminho)
    const mover: MoverItem | undefined =
      !comCaminho.length || (tipo !== "pasta" && tipo !== "outro" && tipo !== "cancelado")
        ? undefined
        : {
            arquivos: comCaminho.map((x) => ({ caminho: x.caminho, certa: x.destino })),
            padrao: tipo === "pasta" && comCaminho.some((x) => x.destino) && !comCaminho.some((x) => x.destino?.conflito) ? "certa" : "fora",
            marcados: true,
          }
    porTipo.set(tipo, [
      ...(porTipo.get(tipo) ?? []),
      {
        chave: cnpj,
        titulo: d.fundo,
        detalhe: d.curto ?? d.motivos[0],
        cnpj,
        arquivos: ds.map((x) => `${x.onde === "nix" ? "NIX · " : ""}${x.pasta}/${x.arquivo}`),
        completo: [...d.motivos, ...d.avisos.map((a) => `⚠ ${a}`)].join("\n"),
        nota: publicado ? "já enviado à CVM" : undefined,
        mover,
      },
    ])
  }
  for (const t of ORDEM_DIV) {
    const itens = porTipo.get(t)
    if (itens?.length) grupos.push({ id: `div-${t}`, titulo: DIVERGENCIA[t].titulo, dica: DIVERGENCIA[t].dica(adm), tom: "erro", itens })
  }

  // 2) arquivos na pasta (o pacote não sai com eles)
  const pend = adm.pacote?.pendencias ?? []
  // CNPJ repetido porque um dos PDFs está com o CNPJ de outro fundo (a CVM diz de quem é): corrigir o nome
  const trocados = pend.filter((p) => p.tipo === "DUPLICADO" && p.cnpjDeOutro)
  const cnpjsTrocados = new Set(trocados.map((p) => p.cnpj))
  const repetidos = pend.filter((p) => p.tipo === "DUPLICADO" && !cnpjsTrocados.has(p.cnpj))
  const semCnpj = pend.filter((p) => p.tipo === "SEM_CNPJ")

  if (trocados.length)
    grupos.push({
      id: "cnpj-trocado",
      titulo: "CNPJ de outro fundo no nome",
      dica: "O nome do arquivo traz o CNPJ de outro fundo. Corrija o CNPJ no nome — o certo está no relatório.",
      tom: "aviso",
      itens: trocados.map((p) => ({
        chave: p.arquivo,
        titulo: p.fundo || p.arquivo,
        detalhe: `Este CNPJ é de ${p.cnpjDeOutro} na CVM`,
        cnpj: p.cnpj ?? undefined,
        arquivos: [p.arquivo],
      })),
    })
  if (repetidos.length) {
    const m = new Map<string, typeof repetidos>()
    for (const p of repetidos) m.set(p.cnpj ?? p.arquivo, [...(m.get(p.cnpj ?? p.arquivo) ?? []), p])
    grupos.push({
      id: "repetidos",
      titulo: "PDF repetido",
      dica: "O mesmo fundo tem dois relatórios diferentes. Deixe só o que foi entregue (a versão antiga pode ir para uma subpasta).",
      tom: "aviso",
      itens: [...m.entries()].map(([cnpj, ps]) => ({
        chave: cnpj,
        titulo: ps[0].fundo || ps[0].arquivo,
        detalhe: `${ps.length} PDFs`,
        cnpj: ps[0].cnpj ?? undefined,
        arquivos: ps.map((p) => p.arquivo),
        mover: ps.some((p) => p.caminho)
          ? { arquivos: ps.flatMap((p) => (p.caminho ? [{ caminho: p.caminho }] : [])), padrao: "substituidos" as const, marcados: false }
          : undefined,
      })),
    })
  }
  // 3) Monday × pasta: item do cliente que na CVM é de outro (transferido, item no cliente errado)
  const { outros, sem, achados } = cobertura(adm)
  if (achados.length)
    grupos.push({
      id: "fora-da-pasta",
      titulo: "Relatório fora da pasta certa",
      dica: "Achados pelo CNPJ em outra pasta do cliente. “Copiar” leva uma cópia para o lugar certo (o original fica onde está); “Mover” leva o próprio arquivo.",
      tom: "info",
      itens: achados.map((o) => ({
        chave: `achado-${o.cnpj}`,
        titulo: o.nome,
        detalhe: o.para === "publicados" ? "→ Publicados (já entregue na CVM)" : o.para === "envio" ? "→ pasta de envio (ainda não entregue)" : "→ pasta de relatórios",
        cnpj: o.cnpj,
        arquivos: o.origem ? [o.origem] : [],
        mover:
          o.origem && o.destino
            ? {
                arquivos: [{ caminho: o.origem, certa: { caminho: o.destino, rotulo: o.para === "publicados" ? "Publicados (já entregue na CVM)" : o.para === "envio" ? "Pasta de envio" : "Pasta de relatórios" } }],
                padrao: "certa" as const,
                marcados: true,
              }
            : undefined,
      })),
    })
  if (outros.length)
    grupos.push({
      id: "monday-outro",
      titulo: "No Monday, mas de outro administrador na CVM",
      dica: "Se o fundo saiu do cliente, mova o item no quadro interno para “Pré-Operacional/Transferidos/Encerrados”.",
      tom: "aviso",
      itens: outros.map((o) => ({ chave: `monday-${o.cnpj}`, titulo: o.nome, detalhe: o.motivo, cnpj: o.cnpj, arquivos: [] })),
    })
  if (semCnpj.length)
    grupos.push({
      id: "sem-cnpj",
      titulo: "Sem CNPJ no nome",
      dica: "Renomeie com o CNPJ do fundo (14 dígitos) ou tire da pasta, se não for relatório.",
      tom: "aviso",
      itens: semCnpj.map((p) => ({
        chave: p.arquivo,
        titulo: p.fundo || p.arquivo,
        arquivos: [p.arquivo],
        mover: p.caminho ? { arquivos: [{ caminho: p.caminho }], padrao: "fora" as const, marcados: true } : undefined,
      })),
    })
  if (sem.length)
    grupos.push({
      id: "sem-relatorio",
      titulo: "Ainda sem relatório",
      dica: "Fundos do quadro interno sem relatório em nenhuma pasta do cliente: ainda não foi feito (ou está com outro nome).",
      tom: "info",
      itens: sem.map((o) => ({ chave: `sem-${o.cnpj}`, titulo: o.nome, cnpj: o.cnpj, arquivos: [] })),
    })
  return grupos
}

export function contarProblemas(adm: AdmPainel) {
  return problemasDe(adm).reduce((s, g) => s + (g.tom === "info" ? 0 : g.itens.length), 0)
}

/** Nada na pasta, nada publicado, nada para empacotar: administradora parada neste trimestre. */
export function semAtividade(adm: AdmPainel) {
  return (
    !adm.totalAEnviar &&
    !(adm.publicados?.pdfs ?? 0) &&
    !((adm.pacote?.relatorios ?? 0) + (adm.pacote?.nix ?? 0)) &&
    !(adm.pacote?.pendencias.length ?? 0) &&
    !divergentes(adm).length
  )
}

/** Ordem na lista: primeiro o que dá para rodar, depois o que só uma pessoa resolve, por último quem ainda está carregando. */
export function prioridade(adm: AdmPainel, painel: Painel) {
  const p = proximoPasso(adm, painel)
  if (p.tipo === "ver") return 0
  if (p.tipo === "executar" || p.tipo === "manual" || p.tipo === "copiar") return 1
  if (contarProblemas(adm)) return 2
  return 3
}

/** Ainda carregando e sem nada para fazer por enquanto (não conta como "precisa de você"). */
export function soCarregando(adm: AdmPainel, painel: Painel) {
  return proximoPasso(adm, painel).tipo === "carregando" && !contarProblemas(adm)
}

/** atencao = tem algo para você · aguardando = falta algo que não é seu (relatório a fazer, grupo no board) · emDia · parado = sem relatórios */
export type Grupo = "atencao" | "emDia" | "aguardando" | "parado"

export function grupoDe(adm: AdmPainel, painel: Painel): Grupo {
  if (proximoPasso(adm, painel).tipo !== "nada" || contarProblemas(adm) > 0) return "atencao"
  if (semAtividade(adm)) return "parado"
  // nada para você fazer, mas também não terminou (ex.: pacote esperando relatórios que ainda não existem)
  if (etapasDe(adm, painel).some((e) => e.estado === "bloqueado" || e.estado === "aviso" || e.estado === "erro")) return "aguardando"
  return "emDia"
}

/** O resumo do topo: quantos passos dá para rodar, quantas coisas conferir e quantos clientes já terminaram. */
export function resumoGeral(painel: Painel) {
  const ativos = painel.administradoras.filter((a) => !semAtividade(a) || jobRodando(a, painel))
  let passos = 0
  let conferir = 0
  let emDia = 0
  for (const a of ativos) {
    const p = proximoPasso(a, painel)
    if (p.tipo === "executar" || p.tipo === "manual" || p.tipo === "copiar") passos++
    conferir += contarProblemas(a)
    if (grupoDe(a, painel) === "emDia") emDia++
  }
  return { passos, conferir, emDia, ativos: ativos.length }
}
