import { arquivosDaAdministradora } from "../arquivos"
import type { Config } from "../config"
import { loadSecrets, type Credencial } from "../secrets"
import { FNET_BASE, SessaoExpirada, acharEntrega, lerResposta, paramsBusca, soDigitos, type Entrega } from "./comum"
import { emSegundoPlano, rodandoEmSegundoPlano } from "../segundo-plano"
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { DATA_DIR } from "../config"
import { naVercel } from "../rede"

/**
 * Consulta "Documentos Enviados" por HTTP puro (sem navegador): login com cookie e POST no mesmo endpoint
 * que a tabela da página usa. Leve o bastante para o painel conferir em tempo real o que já foi entregue,
 * inclusive pelo que os colegas enviam manualmente.
 */

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0"

/** Sessão HTTP mínima: guarda cookies e segue redirecionamentos (fetch puro — roda na Vercel sem navegador). */
class SessaoHttp {
  private cookies = new Map<string, string>()

  private guardar(r: Response) {
    for (const c of r.headers.getSetCookie()) {
      const par = c.split(";")[0]
      const i = par.indexOf("=")
      if (i > 0) this.cookies.set(par.slice(0, i).trim(), par.slice(i + 1).trim())
    }
  }

  async pedir(url: string, init: RequestInit = {}): Promise<{ resposta: Response; urlFinal: string }> {
    let atual = url
    let opcoes: RequestInit = init
    for (let saltos = 0; saltos < 6; saltos++) {
      const cabecalhos = new Headers(opcoes.headers)
      cabecalhos.set("user-agent", UA)
      if (this.cookies.size) cabecalhos.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "))
      const r = await fetch(atual, { ...opcoes, headers: cabecalhos, redirect: "manual", signal: AbortSignal.timeout(30_000) })
      this.guardar(r)
      const destino = r.headers.get("location")
      if (r.status >= 300 && r.status < 400 && destino) {
        atual = new URL(destino, atual).href
        opcoes = { method: "GET" } // redirecionamento após POST vira GET
        continue
      }
      return { resposta: r, urlFinal: atual }
    }
    throw new Error("Fundos.NET: redirecionamentos demais")
  }
}

/*
 * Senha recusada não é tentada de novo: a conta é compartilhada com quem envia à mão, e várias tentativas
 * erradas seguidas podem bloquear o usuário. A recusa fica guardada pela credencial (hash de usuário+senha):
 * trocar a senha na configuração libera na hora; o diagnóstico pode forçar um novo teste.
 */
const gRec = globalThis as unknown as { __loginFnetRecusado?: Map<string, { quando: number; erro: string }> }
// também em disco: reiniciar o app (ou cair numa instância nova) não gasta outra tentativa com a mesma senha
const arquivoRecusas = () => path.join(/*turbopackIgnore: true*/ naVercel() ? path.join(os.tmpdir(), "entrega-cvm") : DATA_DIR, "fnet-senhas-recusadas.json")
const recusados = (gRec.__loginFnetRecusado ??= lerRecusas())
const chaveCredencial = (c: Credencial) => createHash("sha256").update(`${c.user}|${c.pass}`).digest("hex")

function lerRecusas(): Map<string, { quando: number; erro: string }> {
  try {
    return new Map(Object.entries(JSON.parse(fs.readFileSync(arquivoRecusas(), "utf8"))))
  } catch {
    return new Map()
  }
}

function gravarRecusas() {
  try {
    fs.mkdirSync(path.dirname(arquivoRecusas()), { recursive: true })
    fs.writeFileSync(arquivoRecusas(), JSON.stringify(Object.fromEntries(recusados)))
  } catch {
    // só um atalho: sem disco, a recusa vale enquanto o processo viver
  }
}

/** A credencial já foi recusada pelo Fundos.NET (e por isso não é tentada de novo)? */
export function loginRecusado(cred: Credencial | undefined): { quando: string; erro: string } | null {
  const r = cred && recusados.get(chaveCredencial(cred))
  return r ? { quando: new Date(r.quando).toISOString(), erro: r.erro } : null
}

export class ConsultaFnet {
  private sessao: SessaoHttp | null = null
  private logado: Promise<void> | null = null

  constructor(private cred: Credencial) {}

  mesmaCredencial(c: Credencial) {
    return c.user === this.cred.user && c.pass === this.cred.pass
  }

  private async login() {
    const chave = chaveCredencial(this.cred)
    const anterior = recusados.get(chave)
    if (anterior) throw new Error(`${anterior.erro} — não tento de novo para não bloquear a conta; atualize a senha`)
    const nova = new SessaoHttp()
    await nova.pedir(`${FNET_BASE}/login`)
    const { urlFinal } = await nova.pedir(`${FNET_BASE}/CaufLoginCaptcha`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ usuario: soDigitos(this.cred.user), senha: this.cred.pass }).toString(),
    })
    if (/\/login\b/.test(new URL(urlFinal).pathname)) {
      const erro = "Senha do Fundos.NET recusada (foi alterada?)"
      recusados.set(chave, { quando: Date.now(), erro })
      gravarRecusas()
      throw new Error(erro)
    }
    // troca a sessão; consultas em andamento na anterior terminam normalmente
    this.sessao = nova
  }

  private garantirLogin() {
    this.logado ??= this.login().catch((e) => {
      this.logado = null
      throw e
    })
    return this.logado
  }

  /** Só testa o login (diagnóstico). `forcar` tenta de novo mesmo se esta senha já foi recusada. */
  async testarLogin(forcar = false) {
    if (forcar && recusados.delete(chaveCredencial(this.cred))) gravarRecusas()
    this.logado = null
    await this.garantirLogin()
  }

  async entregas(cnpj: string, dataReferencia: string): Promise<Entrega[]> {
    for (let tentativa = 0; ; tentativa++) {
      await this.garantirLogin()
      const sessao = this.sessao!
      const { resposta } = await sessao.pedir(`${FNET_BASE}/documentosenviados/buscarDados`, {
        method: "POST",
        headers: { "X-Requested-With": "XMLHttpRequest", "content-type": "application/x-www-form-urlencoded; charset=UTF-8" },
        body: new URLSearchParams(paramsBusca(cnpj, dataReferencia)).toString(),
      })
      const txt = await resposta.text()
      try {
        return lerResposta(cnpj, txt)
      } catch (e) {
        if (e instanceof SessaoExpirada && tentativa < 2) {
          // só a primeira consulta que percebe a expiração refaz o login; as demais aguardam o mesmo
          if (this.sessao === sessao) this.logado = null
          continue
        }
        throw e
      }
    }
  }
}

/* ── situação em tempo real (cache + atualização em segundo plano) ───────── */

export type EntregaArquivo = { arquivo: string; fundo: string; cnpj: string; dataEntrega: string; versao: number; idDocumento: number }

export type SituacaoFnet = {
  /** PDFs das pastas de origem com entrega confirmada no Fundos.NET (ainda não movidos) */
  entregues: EntregaArquivo[]
  /** PDFs sem entrega encontrada */
  pendentes: number
  /** PDFs ainda não conferidos nesta rodada */
  naoVerificados: number
  verificadoEm?: string
  verificando: boolean
  erro?: string
}

type Estado = {
  /** cnpj → entrega confirmada (permanente para a referência) */
  confirmadas: Map<string, Entrega>
  /** cnpj → instante da última consulta sem entrega */
  semEntrega: Map<string, number>
  verificadoEm?: number
  erro?: string
}

const g = globalThis as unknown as { __consultasFnet?: Map<string, ConsultaFnet>; __situacaoFnet?: Map<string, Estado> }
const clientes = (g.__consultasFnet ??= new Map())
const estados = (g.__situacaoFnet ??= new Map())

const RECHECAR_MS = 30_000
const PARALELO = 4

function tipoRe(cfg: Config) {
  return new RegExp(cfg.fundosnet.tipo, "i")
}

function cliente(conta: string): ConsultaFnet {
  const cred = loadSecrets().fundosnet[conta]
  if (!cred) throw new Error(`Credencial FUNDOSNET_${conta}_* ausente`)
  let c = clientes.get(conta)
  // senha trocada na configuração: cliente novo (e nova tentativa de login)
  if (!c || !c.mesmaCredencial(cred)) {
    c = new ConsultaFnet(cred)
    clientes.set(conta, c)
  }
  return c
}

/** Marca como entregue (ex.: logo após um envio pela própria ferramenta). */
export function registrarEntregaConhecida(conta: string, dataReferencia: string, cnpj: string, e: Entrega) {
  const est = estados.get(`${conta}|${dataReferencia}`)
  est?.confirmadas.set(cnpj, e)
  est?.semEntrega.delete(cnpj)
}

/**
 * Situação dos PDFs "a enviar" de uma administradora. Nunca bloqueia: devolve o que já se sabe e,
 * se estiver velho, dispara a reconferência em segundo plano.
 */
export function situacaoFundosnet(cfg: Config, admId: string): SituacaoFnet {
  const adm = cfg.administradoras.find((a) => a.id === admId)
  if (!adm?.contaFundosnet) return { entregues: [], pendentes: 0, naoVerificados: 0, verificando: false }
  const ref = cfg.trimestre.dataReferencia
  const chave = `${adm.contaFundosnet}|${ref}`
  let est = estados.get(chave)
  if (!est) {
    est = { confirmadas: new Map(), semEntrega: new Map() }
    estados.set(chave, est)
  }
  const tarefa = `fundosnet|${chave}`
  const arquivos = arquivosDaAdministradora(cfg, adm).filter((a) => a.cnpj)
  const agora = Date.now()
  const aConferir = arquivos.filter((a) => !est.confirmadas.has(a.cnpj!) && agora - (est.semEntrega.get(a.cnpj!) ?? 0) > RECHECAR_MS)

  if (aConferir.length) {
    const conta = adm.contaFundosnet
    const alvo = est
    emSegundoPlano(tarefa, async () => {
      try {
        const fila = [...new Set(aConferir.map((a) => a.cnpj!))]
        const c = cliente(conta)
        await Promise.all(
          Array.from({ length: Math.min(PARALELO, fila.length) }, async () => {
            for (let cnpj = fila.shift(); cnpj; cnpj = fila.shift()) {
              const e = acharEntrega(await c.entregas(cnpj, ref), tipoRe(cfg), ref)
              if (e) alvo.confirmadas.set(cnpj, e)
              else alvo.semEntrega.set(cnpj, Date.now())
            }
          })
        )
        alvo.verificadoEm = Date.now()
        alvo.erro = undefined
      } catch (e) {
        alvo.erro = e instanceof Error ? e.message : String(e)
      }
    })
  }

  const entregues: EntregaArquivo[] = []
  let pendentes = 0
  let naoVerificados = 0
  for (const a of arquivos) {
    const e = est.confirmadas.get(a.cnpj!)
    if (e) entregues.push({ arquivo: a.nome, fundo: a.fundo, cnpj: a.cnpj!, dataEntrega: e.dataEntrega, versao: e.versaoDocumento, idDocumento: e.idDocumento })
    else if (est.semEntrega.has(a.cnpj!)) pendentes++
    else naoVerificados++
  }
  return {
    entregues,
    pendentes,
    naoVerificados,
    verificadoEm: est.verificadoEm ? new Date(est.verificadoEm).toISOString() : undefined,
    verificando: rodandoEmSegundoPlano(tarefa),
    erro: est.erro,
  }
}
