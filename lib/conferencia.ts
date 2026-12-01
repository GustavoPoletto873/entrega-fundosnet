import { arquivosDaAdministradora, listarRelatorios, nixDaAdministradora } from "./arquivos"
import type { AdministradoraCfg, Config } from "./config"
import { cadastroCvm, cadastroCvmAgora, nomeCurtoCvm, type CadastroCvm, type RegistroCvm } from "./cvm"
import { formatarCnpj } from "./fundosnet/comum"
import { clientesInternoAgora, clientesInternoEmCache } from "./interno"
import { pastaCerta, type DestinoSugerido } from "./mover"
import { relativoAoTrimestre } from "./vfs"

/*
 * Conferência CVM × Monday, antes de publicar (Fundos.NET, pacote do board EXT, e-mail):
 *   1. no cadastro da CVM, o fundo (CNPJ do arquivo) tem como administrador — ou gestor, conforme o cliente —
 *      o CNPJ configurado para a administradora em que o PDF está;
 *   2. no quadro interno do Monday (grupo do trimestre), o item desse CNPJ é do mesmo "Cliente".
 * Qualquer diferença segura o fundo até alguém resolver (mover o PDF, corrigir o Monday) ou liberar
 * explicitamente aquele fundo na execução.
 */

export type Veredicto = {
  cnpj: string
  ok: boolean
  /** por que não pode publicar (vazio quando ok) */
  motivos: string[]
  /** não impedem, mas valem um olhar (ex.: fundo em liquidação, item duplicado no Monday) */
  avisos: string[]
  /** quem a CVM mostra no papel conferido (ex.: "VORTX DTVM LTDA.") */
  cvm?: string
  /** "Cliente" do(s) item(ns) no quadro interno */
  monday: string[]
  /** o problema principal, para o painel agrupar pelo que fazer (só quando não ok) */
  tipo?: TipoDivergencia
  /** uma linha curta para o painel (ex.: "Administrado pela Vortx") */
  curto?: string
  /** quando o fundo é de outro cliente nosso: o nome dele (PDF na pasta errada) */
  dono?: string
  donoId?: string
}

/**
 * cnpj = CNPJ fora do cadastro · cancelado = encerrado antes da data-base · pasta = é de outro cliente nosso ·
 * outro = de um administrador/gestor que não atendemos · monday = só o quadro interno não bate
 */
export type TipoDivergencia = "cnpj" | "cancelado" | "pasta" | "outro" | "monday"

export type Fontes = {
  cadastro: CadastroCvm
  /** null = a administradora não usa o quadro interno (só a CVM é conferida) */
  clientes: Map<string, string[]> | null
}

const CANCELADO = (r: RegistroCvm) => /cancelad/i.test(r.situacao)
const dataBr = (iso: string) => iso.split("-").reverse().join("/")

/** Último dia do mês de referência ("09/2026" → "2026-09-30"). */
function fimDaReferencia(ref: string) {
  const [mm, aaaa] = ref.split("/").map(Number)
  return new Date(Date.UTC(aaaa, mm, 0)).toISOString().slice(0, 10)
}

/** Confere um CNPJ para a administradora `adm`. */
export function conferirCnpj(cfg: Config, adm: AdministradoraCfg, cnpj: string, f: Fontes): Veredicto {
  const v: Veredicto = { cnpj, ok: true, motivos: [], avisos: [], monday: [] }
  const regra = adm.cvm

  if (regra) {
    const regs = f.cadastro.porCnpj.get(cnpj) ?? []
    // cancelado depois da data-base ainda deve o informe do trimestre: conta como ativo (com aviso)
    const fim = fimDaReferencia(cfg.trimestre.dataReferencia)
    const ativos = regs.filter((r) => !CANCELADO(r) || r.desde > fim)
    const papel = (r: RegistroCvm) => (regra.papel === "gestor" ? r.gestor : r.administrador)
    if (!regs.length) {
      v.motivos.push("CNPJ não está no cadastro da CVM — confira o CNPJ no nome do arquivo")
      v.tipo = "cnpj"
      v.curto = "CNPJ não existe na CVM"
    } else if (!ativos.length) {
      const ultimo = [...regs].sort((a, b) => b.desde.localeCompare(a.desde))[0]
      v.motivos.push(`Fundo cancelado na CVM${ultimo.desde ? ` em ${dataBr(ultimo.desde)}` : ""}, antes da data-base ("${ultimo.nome}")`)
      v.tipo = "cancelado"
      v.curto = `Cancelado na CVM${ultimo.desde ? ` em ${dataBr(ultimo.desde)}` : ""}`
    } else {
      const certo = ativos.find((r) => regra.cnpjs.includes(papel(r)?.cnpj ?? ""))
      const r = certo ?? ativos[0]
      const quem = papel(r)
      v.cvm = quem ? nomeCurtoCvm(quem.nome) : `(sem ${regra.papel})`
      if (!certo) {
        // o fundo é de outro cliente nosso? diz de quem — é o caso mais comum (PDF na pasta errada)
        const dono = cfg.administradoras.find((a) => a !== adm && a.cvm?.papel === regra.papel && a.cvm.cnpjs.includes(quem?.cnpj ?? ""))
        v.motivos.push(
          `Na CVM o ${regra.papel} é ${v.cvm}${quem ? ` (${formatarCnpj(quem.cnpj)})` : ""}${dono ? ` — fundo da ${dono.nome}` : ""}, não ${adm.nome}`
        )
        v.tipo = dono ? "pasta" : "outro"
        v.dono = dono?.nome
        v.donoId = dono?.id
        v.curto = dono ? `É da ${dono.nome}` : `${regra.papel === "gestor" ? "Gestão" : "Administrado"}: ${v.cvm}`
      }
      if (CANCELADO(r)) v.avisos.push(`Cancelado na CVM em ${dataBr(r.desde)}, depois da data-base`)
      else if (r.situacao && !/funcionamento normal/i.test(r.situacao)) v.avisos.push(`Na CVM: ${r.situacao.toLowerCase()}`)
    }
  }

  if (f.clientes && adm.clienteInterno) {
    const meu = adm.clienteInterno.toUpperCase()
    v.monday = f.clientes.get(cnpj) ?? []
    const outros = [...new Set(v.monday.filter((c) => c !== meu))]
    if (!v.monday.length) {
      v.motivos.push(`Sem item com este CNPJ no quadro interno (grupo "${cfg.monday.interno?.grupo}")`)
      v.curto ??= "Falta no quadro interno do Monday"
    } else if (!v.monday.includes(meu)) {
      v.motivos.push(`No Monday o fundo é do cliente ${outros.join(", ")}, não ${adm.clienteInterno}`)
      v.curto ??= `No Monday é de ${outros.join(", ")}`
    } else if (outros.length) v.avisos.push(`No Monday também há item deste CNPJ como ${outros.join(", ")}`)
    if (v.motivos.length) v.tipo ??= "monday"
  }

  v.ok = !v.motivos.length
  return v
}

/** Lê CVM e Monday agora (antes de publicar). Lança erro se não der para conferir — melhor não publicar no escuro. */
export async function fontesAgora(cfg: Config, adm: AdministradoraCfg): Promise<Fontes> {
  const usaMonday = !!(adm.clienteInterno && cfg.monday.interno)
  const [cadastro, clientes] = await Promise.all([
    adm.cvm ? cadastroCvm() : Promise.resolve({ porCnpj: new Map(), baixadoEm: "" } as CadastroCvm),
    usaMonday
      ? clientesInternoAgora(cfg).catch((e) => {
          throw new Error(`Não deu para ler o quadro interno do Monday (${e instanceof Error ? e.message : String(e)})`)
        })
      : Promise.resolve(null),
  ])
  return { cadastro, clientes }
}

/** Conferidor pronto para usar numa execução: `null` quando a administradora não tem regra nenhuma. */
export async function conferidorDaExecucao(cfg: Config, adm: AdministradoraCfg): Promise<((cnpj: string) => Veredicto) | null> {
  if (!adm.cvm && !adm.clienteInterno) return null
  const f = await fontesAgora(cfg, adm)
  return (cnpj) => conferirCnpj(cfg, adm, cnpj, f)
}

/**
 * Conferência pronta para quem só precisa do veredicto de cada CNPJ (pacote, e-mail): nunca lança erro —
 * "carregando"/"erro" viram bloqueio para quem usa.
 */
export type Conferidor =
  | { estado: "pronto"; veredicto: (cnpj: string) => Veredicto; liberar: Set<string> }
  | { estado: "carregando" }
  | { estado: "erro"; erro: string }

/** Na execução: lê CVM e Monday agora. `null` = administradora sem regra nenhuma. */
export async function conferidorFresco(cfg: Config, adm: AdministradoraCfg, liberar?: unknown): Promise<Conferidor | null> {
  try {
    const fn = await conferidorDaExecucao(cfg, adm)
    return fn ? { estado: "pronto", veredicto: fn, liberar: lerLiberados(liberar) } : null
  } catch (e) {
    return { estado: "erro", erro: e instanceof Error ? e.message : String(e) }
  }
}

/** No painel: usa o que já foi lido (nunca espera). */
export function conferidorDoPainel(cfg: Config, adm: AdministradoraCfg): Conferidor | null {
  if (!adm.cvm && !adm.clienteInterno) return null
  const cvm = adm.cvm ? cadastroCvmAgora() : { cad: { porCnpj: new Map(), baixadoEm: "" } as CadastroCvm, carregando: false, erro: undefined }
  const usaMonday = !!(adm.clienteInterno && cfg.monday.interno)
  const mon = usaMonday ? clientesInternoEmCache() : { clientes: null, erro: undefined }
  if (!cvm.cad || (usaMonday && !mon.clientes)) {
    const erro = (!cvm.cad && cvm.erro) || (usaMonday && !mon.clientes && mon.erro)
    return erro && !cvm.carregando ? { estado: "erro", erro: String(erro) } : { estado: "carregando" }
  }
  const f: Fontes = { cadastro: cvm.cad, clientes: mon.clientes }
  const cache = new Map<string, Veredicto>()
  return {
    estado: "pronto",
    liberar: new Set(),
    veredicto: (cnpj) => {
      let v = cache.get(cnpj)
      if (!v) cache.set(cnpj, (v = conferirCnpj(cfg, adm, cnpj, f)))
      return v
    },
  }
}

/** Texto curto de um veredicto para o relatório da execução. */
export function textoVeredicto(v: Veredicto) {
  return [...v.motivos, ...v.avisos.map((a) => `⚠ ${a}`)].join(" · ")
}

/** CNPJs liberados pela pessoa na execução (só os de 14 dígitos). */
export function lerLiberados(lista: unknown): Set<string> {
  return new Set((Array.isArray(lista) ? lista : []).map((c) => String(c).replace(/\D/g, "")).filter((c) => c.length === 14))
}

/* ── painel ─────────────────────────────────────────────────────────── */

export type DivergenciaPainel = {
  arquivo: string
  /** subpasta onde o PDF está (ex.: "PARTE 1", "_publicados") */
  pasta: string
  /** origem = ainda vai ser enviado/empacotado a partir da pasta de origem; publicados = já entregue na CVM; nix = relatório NIX (só vai no pacote) */
  onde: "origem" | "publicados" | "nix"
  fundo: string
  cnpj: string
  motivos: string[]
  avisos: string[]
  tipo?: TipoDivergencia
  curto?: string
  dono?: string
  /** o PDF, relativo à pasta do trimestre (com "/") — para mover */
  caminho: string
  /** fundo de outro cliente nosso: a pasta certa dele (para o botão Mover) */
  destino?: DestinoSugerido
}

export type ConferenciaPainel = {
  estado: "ok" | "divergente" | "carregando" | "erro"
  /** ex.: "administrador ID CTVM S.A." */
  regra: string | null
  /** fundos (CNPJs) conferidos */
  conferidos: number
  divergentes: DivergenciaPainel[]
  /** fundos ok, mas com algo para olhar */
  avisos: DivergenciaPainel[]
  erro?: string
}

export type SituacaoCvm = { publicadoEm?: string; baixadoEm?: string; copiaAntiga?: boolean; carregando: boolean; erro?: string }

/** Situação do cadastro da CVM para o topo do painel (dispara o download em segundo plano, se preciso). */
export function situacaoCvm(): SituacaoCvm {
  const c = cadastroCvmAgora()
  return { publicadoEm: c.cad?.publicadoEm, baixadoEm: c.cad?.baixadoEm, copiaAntiga: c.cad?.copiaAntiga, carregando: c.carregando, erro: c.erro }
}

/** PDFs que a administradora publica: os a enviar/empacotar, os já publicados (quem entrega na CVM) e os NIX do pacote. */
function arquivosParaConferir(cfg: Config, adm: AdministradoraCfg) {
  const origem = arquivosDaAdministradora(cfg, adm).filter((a) => !/^NIX[_\s-]/i.test(a.nome))
  const publicados = adm.canais.includes("fundosnet") && adm.pastas.publicados ? listarRelatorios(cfg, [adm.pastas.publicados]) : []
  const nix = adm.canais.includes("pacote") ? nixDaAdministradora(cfg, adm) : []
  return [
    ...origem.map((a) => ({ a, onde: "origem" as const })),
    ...publicados.map((a) => ({ a, onde: "publicados" as const })),
    ...nix.map((a) => ({ a, onde: "nix" as const })),
  ]
}

/** Conferência para o painel: nunca espera (usa o que já foi lido da CVM e do Monday). */
export function conferenciaPainel(cfg: Config, adm: AdministradoraCfg): ConferenciaPainel | null {
  const c = conferidorDoPainel(cfg, adm)
  if (!c) return null
  const regra = adm.cvm ? `${adm.cvm.papel} ${adm.cvm.cnpjs.map(formatarCnpj).join(" / ")}` : null
  const vazio = { regra, conferidos: 0, divergentes: [], avisos: [] }
  if (c.estado === "carregando") return { ...vazio, estado: "carregando" }
  if (c.estado === "erro") return { ...vazio, estado: "erro", erro: c.erro }
  const r = conferirAdministradora(cfg, adm, c.veredicto)
  return { estado: r.divergentes.length ? "divergente" : "ok", regra, ...r }
}

/** Confere todos os PDFs que a administradora publica (painel e linha de comando). */
export function conferirAdministradora(cfg: Config, adm: AdministradoraCfg, f: Fontes | ((cnpj: string) => Veredicto)) {
  const veredicto = typeof f === "function" ? f : (cnpj: string) => conferirCnpj(cfg, adm, cnpj, f)
  const divergentes: DivergenciaPainel[] = []
  const avisos: DivergenciaPainel[] = []
  const vistos = new Map<string, Veredicto>()
  for (const { a, onde } of arquivosParaConferir(cfg, adm)) {
    if (!a.cnpj) continue
    const v = vistos.get(a.cnpj) ?? veredicto(a.cnpj)
    vistos.set(a.cnpj, v)
    const caminho = relativoAoTrimestre(a.arquivo, cfg.trimestre.pastaBase) ?? a.arquivo
    const d: DivergenciaPainel = { arquivo: a.nome, pasta: a.grupo, caminho, onde, fundo: a.fundo, cnpj: a.cnpj, motivos: v.motivos, avisos: v.avisos, tipo: v.tipo, curto: v.curto, dono: v.dono }
    // PDF de outro cliente nosso: diz qual é a pasta certa dele
    const dono = !v.ok && v.tipo === "pasta" && v.donoId ? cfg.administradoras.find((x) => x.id === v.donoId) : undefined
    if (dono) d.destino = pastaCerta(cfg, dono, a.cnpj, onde === "nix") ?? undefined
    if (!v.ok) divergentes.push(d)
    else if (v.avisos.length) avisos.push(d)
  }
  return { conferidos: vistos.size, divergentes, avisos }
}
