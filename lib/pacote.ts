import fs from "node:fs"
import path from "node:path"
import { arquivosDaAdministradora, listarRelatorios, nixDaAdministradora, type ArquivoCvm } from "./arquivos"
import {
  grupoMonday,
  nomeNixPadrao,
  nomeProtocoloPadrao,
  nomeRelatorioPadrao,
  pastaPacote,
  type AdministradoraCfg,
  type Config,
} from "./config"
import type { Job } from "./jobs"
import { MondayClient, PREFIXO_PACOTE, invalidarStatusMonday, nomesDeArquivos } from "./monday"
import { conferirProtocolos, nomesConferem } from "./protocolos"
import { criarZipComNomes } from "./zip"
import { formatarCnpj } from "./fundosnet/comum"
import { nomeBase, relativoAoTrimestre } from "./vfs"
import { conferidorFresco, textoVeredicto, type Conferidor } from "./conferencia"
import { cadastroCvmAgora } from "./cvm"

/**
 * Pacote do trimestre por administradora:
 *   <ADM>\_Pacote 3T2026\Relatórios CVM\CVM_<CNPJ>_<NOME>_3° TRIMESTRE.pdf
 *   <ADM>\_Pacote 3T2026\Relatórios NIX\NIX_<CNPJ>_<NOME>_3° TRIMESTRE.pdf
 *   <ADM>\_Pacote 3T2026\Protocolos\<CNPJ>_Informes_Periódicos_-_Informe_Trimestral_09-2026.pdf
 * + dois zips (relatórios / protocolos) anexados em linhas "📦" do board EXT — em vez de um PDF por fundo.
 * Os arquivos originais não são renomeados nem movidos: o pacote é uma cópia padronizada.
 */

export const SUBPASTAS = { relatorios: "Relatórios CVM", nix: "Relatórios NIX", protocolos: "Protocolos" } as const

type Entrada = { origem: string; nome: string; cnpj: string | null; fundo: string }

export type ConteudoPacote = {
  relatorios: Entrada[]
  nix: Entrada[]
  protocolos: Entrada[]
  /** motivos que bloqueiam a geração (o botão só libera sem nenhum) */
  bloqueios: string[]
  /** detalhes por arquivo dos bloqueios (para o relatório da execução) */
  problemas: {
    arquivo: string
    fundo: string
    cnpj: string | null
    detalhe: string
    tipo: "SEM_CNPJ" | "DUPLICADO" | "SEM_PROTOCOLO" | "DIVERGENTE"
    /** PDF repetido cujo nome não bate com o fundo deste CNPJ na CVM: provavelmente o CNPJ do nome está errado */
    cnpjDeOutro?: string
    /** caminho completo do PDF (para o painel oferecer "Mover") */
    origem?: string
  }[]
}

function fontesRelatorios(cfg: Config, adm: AdministradoraCfg): ArquivoCvm[] {
  // quem entrega na CVM: o que já foi publicado; os demais: o que está nas pastas de origem
  if (adm.canais.includes("fundosnet") && adm.pastas.publicados) return listarRelatorios(cfg, [adm.pastas.publicados])
  return arquivosDaAdministradora(cfg, adm).filter((a) => !/^NIX[_\s-]/i.test(a.nome))
}

function verificar(lista: ArquivoCvm[], rotulo: string, c: ConteudoPacote, nomeNaCvm?: (cnpj: string) => string | null) {
  const porCnpj = new Map<string, ArquivoCvm[]>()
  for (const a of lista) {
    if (!a.cnpj) {
      c.problemas.push({ arquivo: a.nome, fundo: a.fundo, cnpj: null, tipo: "SEM_CNPJ", detalhe: `${rotulo}: nome sem CNPJ — não dá para padronizar`, origem: a.arquivo })
      continue
    }
    porCnpj.set(a.cnpj, [...(porCnpj.get(a.cnpj) ?? []), a])
  }
  for (const [cnpj, arqs] of porCnpj)
    if (arqs.length > 1) {
      // nomes de fundos diferentes no mesmo CNPJ: a CVM diz qual é o certo (o outro está com o CNPJ trocado)
      const naCvm = nomeNaCvm?.(cnpj) ?? null
      const bate = (a: ArquivoCvm) => !naCvm || nomesConferem(a.fundo, naCvm)
      const algumBate = arqs.some(bate)
      for (const a of arqs) {
        const trocado = !!naCvm && algumBate && !bate(a)
        c.problemas.push({
          arquivo: `${a.grupo}/${a.nome}`,
          fundo: a.fundo,
          cnpj,
          tipo: "DUPLICADO",
          cnpjDeOutro: trocado ? naCvm! : undefined,
          origem: a.arquivo,
          detalhe: trocado
            ? `${rotulo}: "${a.fundo}" está com o CNPJ ${formatarCnpj(cnpj)}, que na CVM é de ${naCvm} — corrija o CNPJ no nome do arquivo`
            : `${rotulo}: ${arqs.length} PDFs para ${formatarCnpj(cnpj)} — deixe só o que foi entregue`,
        })
      }
    }
  return [...porCnpj.values()].filter((a) => a.length === 1).map((a) => a[0])
}

/**
 * `conf`: conferência CVM × Monday — fundo divergente (e não liberado) segura o pacote, como um CNPJ duplicado.
 * Sem `conf` (null) a conferência fica de fora (pré-checagem rápida; a execução sempre confere).
 */
export function montarConteudo(cfg: Config, adm: AdministradoraCfg, conf: Conferidor | null = null): ConteudoPacote {
  const c: ConteudoPacote = { relatorios: [], nix: [], protocolos: [], bloqueios: [], problemas: [] }
  const usaFnet = adm.canais.includes("fundosnet")

  // nome do fundo na CVM (só o que já está em memória: nunca espera o download)
  const cad = cadastroCvmAgora().cad
  const nomeNaCvm = (cnpj: string) => cad?.porCnpj.get(cnpj)?.[0]?.nome ?? null
  const relatorios = verificar(fontesRelatorios(cfg, adm), "Relatório CVM", c, nomeNaCvm)
  c.relatorios = relatorios.map((a) => ({ origem: a.arquivo, nome: nomeRelatorioPadrao(cfg, a.cnpj!, a.fundo), cnpj: a.cnpj, fundo: a.fundo }))

  const nix = verificar(nixDaAdministradora(cfg, adm), "Relatório NIX", c, nomeNaCvm)
  c.nix = nix.map((a) => ({ origem: a.arquivo, nome: nomeNixPadrao(cfg, a.cnpj!, a.fundo), cnpj: a.cnpj, fundo: a.fundo }))

  if (conf?.estado === "pronto") {
    // relatório e NIX do mesmo fundo: uma linha só por CNPJ
    const vistos = new Set<string>()
    for (const a of [...relatorios, ...nix]) {
      if (!a.cnpj || vistos.has(a.cnpj)) continue
      vistos.add(a.cnpj)
      const v = conf.veredicto(a.cnpj)
      if (!v.ok && !conf.liberar.has(a.cnpj)) c.problemas.push({ arquivo: `${a.grupo}/${a.nome}`, fundo: a.fundo, cnpj: a.cnpj, tipo: "DIVERGENTE", detalhe: textoVeredicto(v) })
    }
  }

  if (usaFnet) {
    const conf = conferirProtocolos(cfg, adm)
    for (const a of relatorios) {
      const p = conf?.protocoloDe.get(conf.lista.find((x) => x.arquivo === a.arquivo)!)
      if (p) c.protocolos.push({ origem: p, nome: nomeProtocoloPadrao(cfg, a.cnpj!), cnpj: a.cnpj, fundo: a.fundo })
      else c.problemas.push({ arquivo: a.nome, fundo: a.fundo, cnpj: a.cnpj, tipo: "SEM_PROTOCOLO", detalhe: "Publicado sem protocolo — rode Organizar no Fundos.NET" })
    }
  }

  // motivos de bloqueio (resumo)
  const aEnviar = usaFnet ? arquivosDaAdministradora(cfg, adm) : []
  // arquivo sem CNPJ na pasta de envio não tem como ser entregue: é pendência (renomear ou tirar da pasta)
  for (const a of aEnviar.filter((x) => !x.cnpj))
    c.problemas.push({ arquivo: `${a.grupo}/${a.nome}`, fundo: a.fundo, cnpj: null, tipo: "SEM_CNPJ", detalhe: "Na pasta a enviar, mas sem CNPJ no nome — renomeie ou tire da pasta se não for relatório", origem: a.arquivo })
  if (aEnviar.length)
    c.bloqueios.push(
      `${aEnviar.length} PDF(s) ainda na pasta a enviar${aEnviar.length <= 3 ? ` (${aEnviar.map((a) => a.fundo || a.nome).join(", ")})` : ""} — envie ou organize antes`
    )
  const conta = (t: string) => c.problemas.filter((p) => p.tipo === t).length
  if (conta("SEM_PROTOCOLO")) c.bloqueios.push(`${conta("SEM_PROTOCOLO")} publicado(s) sem protocolo`)
  if (conta("DUPLICADO")) c.bloqueios.push(`${conta("DUPLICADO")} PDF(s) com CNPJ duplicado`)
  if (conta("SEM_CNPJ")) c.bloqueios.push(`${conta("SEM_CNPJ")} PDF(s) sem CNPJ no nome`)
  if (conta("DIVERGENTE")) c.bloqueios.push(`${conta("DIVERGENTE")} fundo(s) com divergência CVM × Monday`)
  if (conf?.estado === "carregando") c.bloqueios.push("Conferindo CVM × Monday…")
  if (conf?.estado === "erro") c.bloqueios.push(`Sem a conferência CVM × Monday: ${conf.erro}`)
  if (!c.relatorios.length && !c.nix.length) c.bloqueios.push("Nenhum relatório para empacotar")
  return c
}

export type ResumoPacote = {
  liberado: boolean
  bloqueios: string[]
  relatorios: number
  nix: number
  protocolos: number
  pasta: string
  /** a conferência CVM × Monday ainda está carregando (o pacote espera por ela) */
  conferindo: boolean
  /** problemas por arquivo (até 200) — o que alguém precisa resolver na pasta; `caminho` relativo à pasta do trimestre */
  pendencias: (Omit<ConteudoPacote["problemas"][number], "origem"> & { caminho?: string })[]
}

export function resumoPacote(cfg: Config, adm: AdministradoraCfg, conf: Conferidor | null = null): ResumoPacote {
  const c = montarConteudo(cfg, adm, conf)
  return {
    liberado: !c.bloqueios.length,
    bloqueios: c.bloqueios,
    relatorios: c.relatorios.length,
    nix: c.nix.length,
    protocolos: c.protocolos.length,
    pasta: pastaPacote(cfg, adm),
    // divergências CVM × Monday aparecem no painel pela conferência (com o motivo completo), não aqui
    pendencias: c.problemas
      .filter((p) => p.tipo !== "DIVERGENTE")
      .slice(0, 200)
      .map(({ origem, ...p }) => ({ ...p, caminho: (origem && relativoAoTrimestre(origem, cfg.trimestre.pastaBase)) || undefined })),
    conferindo: conf?.estado === "carregando",
  }
}

/* ── execução ─────────────────────────────────────────────────────── */

export type OpcoesPacote = {
  modo: "simular" | "enviar"
  /** CNPJs com divergência CVM × Monday liberados pela pessoa */
  liberar?: string[]
}

/** Copia para a subpasta com o nome padrão e remove PDFs que não fazem mais parte do pacote (só dentro do _Pacote). */
function sincronizarSubpasta(dir: string, entradas: Entrada[]) {
  fs.mkdirSync(dir, { recursive: true })
  const nomes = new Set(entradas.map((e) => e.nome))
  for (const f of fs.readdirSync(dir)) if (/\.pdf$/i.test(f) && !nomes.has(f)) fs.unlinkSync(path.join(/*turbopackIgnore: true*/ dir, f))
  for (const e of entradas) fs.copyFileSync(e.origem, path.join(/*turbopackIgnore: true*/ dir, e.nome))
}

export async function executarPacote(cfg: Config, adm: AdministradoraCfg, opts: OpcoesPacote, job: Job) {
  if (!adm.canais.includes("pacote") || !adm.monday) throw new Error(`${adm.nome} não tem pacote/board EXT configurado`)
  job.log("Conferindo CVM × Monday…")
  const c = montarConteudo(cfg, adm, await conferidorFresco(cfg, adm, opts.liberar))
  const pasta = pastaPacote(cfg, adm)
  job.total = opts.modo === "simular" ? c.relatorios.length + c.nix.length + c.protocolos.length + c.problemas.length : c.problemas.length + 2
  job.log(`${adm.nome}: ${c.relatorios.length} relatório(s) CVM, ${c.nix.length} NIX, ${c.protocolos.length} protocolo(s) — pasta ${pasta}`)

  for (const p of c.problemas) job.registrar({ arquivo: p.arquivo, fundo: p.fundo, cnpj: p.cnpj, status: p.tipo, detalhe: p.detalhe })
  if (c.bloqueios.length) {
    job.log(`BLOQUEADO: ${c.bloqueios.join("; ")}`)
    if (opts.modo === "enviar") throw new Error(`Pacote bloqueado: ${c.bloqueios.join("; ")}`)
  }

  if (opts.modo === "simular") {
    for (const [lista, sub] of [
      [c.relatorios, SUBPASTAS.relatorios],
      [c.nix, SUBPASTAS.nix],
      [c.protocolos, SUBPASTAS.protocolos],
    ] as const)
      for (const e of lista) job.registrar({ arquivo: nomeBase(e.origem), fundo: e.fundo, cnpj: e.cnpj, status: "PRONTO", detalhe: `→ ${sub}\\${e.nome}` })
    return
  }

  // 1) pastas separadas com nomes padronizados
  sincronizarSubpasta(path.join(/*turbopackIgnore: true*/ pasta, SUBPASTAS.relatorios), c.relatorios)
  if (c.nix.length) sincronizarSubpasta(path.join(/*turbopackIgnore: true*/ pasta, SUBPASTAS.nix), c.nix)
  if (c.protocolos.length) sincronizarSubpasta(path.join(/*turbopackIgnore: true*/ pasta, SUBPASTAS.protocolos), c.protocolos)
  job.log(`pastas padronizadas atualizadas em ${pasta}`)

  // 2) zips (também ficam na pasta do pacote)
  const zips = zipsDoPacote(cfg, adm, c)
  job.total = c.problemas.length + zips.length

  // 3) Monday EXT: uma linha por zip no grupo do trimestre; substitui o zip anterior
  const mc = MondayClient.doEnv()
  try {
    for (const z of zips) {
      if (job.cancelado) break
      const destino = path.join(/*turbopackIgnore: true*/ pasta, z.nome)
      const zip = await criarZipComNomes(z.entradas, destino)
      const mb = (zip.bytes / 1024 / 1024).toFixed(1)
      try {
        const linha = await prepararLinhaPacote(mc, cfg, adm, z.linha)
        await mc.anexar(linha.itemId, linha.coluna, zip.caminho)
        job.registrar({ arquivo: z.nome, fundo: `${z.entradas.length} arquivo(s), ${mb} MB`, status: "ANEXADO", detalhe: `"${z.linha}" em ${linha.local}`, destino })
      } catch (e) {
        job.registrar({ arquivo: z.nome, fundo: `${z.entradas.length} arquivo(s), ${mb} MB`, status: "ERRO", detalhe: e instanceof Error ? e.message : String(e), destino })
      }
    }
  } finally {
    invalidarStatusMonday(adm.monday.boardId)
  }
}

export type ZipPacote = { nome: string; linha: string; entradas: { origem: string; nomeNoZip: string }[] }

/** Os dois zips do trimestre (relatórios CVM + NIX / protocolos) e a linha "📦" de cada um no board EXT. */
export function zipsDoPacote(cfg: Config, adm: AdministradoraCfg, c: ConteudoPacote): ZipPacote[] {
  const rot = cfg.trimestre.rotulo
  const zips: ZipPacote[] = []
  const entradasRel = [
    ...c.relatorios.map((e) => ({ origem: e.origem, nomeNoZip: `${SUBPASTAS.relatorios}/${e.nome}` })),
    ...c.nix.map((e) => ({ origem: e.origem, nomeNoZip: `${SUBPASTAS.nix}/${e.nome}` })),
  ]
  if (entradasRel.length) zips.push({ nome: `Relatórios - ${adm.nome} - ${rot}.zip`, linha: `${PREFIXO_PACOTE} Relatórios ${rot}`, entradas: entradasRel })
  if (c.protocolos.length)
    zips.push({
      nome: `Protocolos - ${adm.nome} - ${rot}.zip`,
      linha: `${PREFIXO_PACOTE} Protocolos ${rot}`,
      entradas: c.protocolos.map((e) => ({ origem: e.origem, nomeNoZip: `${SUBPASTAS.protocolos}/${e.nome}` })),
    })
  return zips
}

/** Acha (ou cria) a linha "📦" no grupo do trimestre do board EXT e esvazia o zip anterior. */
export async function prepararLinhaPacote(mc: MondayClient, cfg: Config, adm: AdministradoraCfg, linha: string) {
  if (!adm.monday) throw new Error(`${adm.nome} não tem board EXT configurado`)
  const rot = cfg.trimestre.rotulo
  if (![`${PREFIXO_PACOTE} Relatórios ${rot}`, `${PREFIXO_PACOTE} Protocolos ${rot}`].includes(linha)) throw new Error(`Linha de pacote inesperada: ${linha}`)
  const boardId = adm.monday.boardId
  const coluna = cfg.monday.colunaArquivo
  const { board, grupo } = await mc.grupoPorTitulo(boardId, grupoMonday(cfg, adm))
  const linhas = await mc.itensBrutos(boardId, grupo.id, [coluna])
  const existente = linhas.find((l) => l.name.trim() === linha)
  const itemId = existente?.id ?? (await mc.criarItem(boardId, grupo.id, linha))
  if (existente && nomesDeArquivos(existente.valores[coluna]?.value).length) await mc.limparArquivos(boardId, itemId, coluna)
  return { itemId, coluna, boardId, local: `${board} / ${grupo.title}` }
}
