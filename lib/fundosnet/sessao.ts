import "server-only"
import type { Credencial } from "../secrets"
import { FundosNetClient } from "./client"

/*
 * App publicado: cada fundo é uma requisição. Abrir o Chromium e logar a cada uma custaria ~10 s, então o
 * navegador logado fica guardado enquanto a instância da função estiver viva, um por conta do Fundos.NET.
 * As requisições da mesma conta entram em fila (uma página só por vez).
 */

type Sessao = { cliente: Promise<FundosNetClient>; fila: Promise<unknown>; logs: string[] }

const g = globalThis as unknown as { __sessoesFnet?: Map<string, Sessao> }
const sessoes = (g.__sessoesFnet ??= new Map())

function abrir(conta: string, cred: Credencial, logs: string[]): Promise<FundosNetClient> {
  return (async () => {
    const fn = await FundosNetClient.launch({ headless: true }, (m) => logs.push(m))
    try {
      await fn.login(cred)
    } catch (e) {
      await fn.close()
      throw e
    }
    return fn
  })().catch((e) => {
    sessoes.delete(conta)
    throw e
  })
}

/** Roda `tarefa` com o navegador logado da conta, depois das tarefas anteriores da mesma conta. Devolve também o log. */
export async function comFundosNet<T>(conta: string, cred: Credencial, tarefa: (fn: FundosNetClient) => Promise<T>): Promise<{ resultado: T; logs: string[] }> {
  let s = sessoes.get(conta)
  if (!s) {
    const logs: string[] = []
    s = { cliente: abrir(conta, cred, logs), fila: Promise.resolve(), logs }
    sessoes.set(conta, s)
  }
  const sessao = s
  const vez = sessao.fila.then(async () => {
    sessao.logs.length = 0
    let fn = await sessao.cliente
    if (!fn.browser.isConnected()) {
      // o Chromium morreu (instância congelada/reciclada): abre outro
      sessao.cliente = abrir(conta, cred, sessao.logs)
      fn = await sessao.cliente
    }
    try {
      const resultado = await tarefa(fn)
      return { resultado, logs: [...sessao.logs] }
    } catch (e) {
      // erro de navegador (página fechada etc.): na próxima vez abre do zero
      if (/Target .*closed|Browser has been closed|has been disconnected/i.test(String(e))) {
        sessoes.delete(conta)
        await fn.close()
      }
      throw e
    }
  })
  sessao.fila = vez.catch(() => {})
  return vez
}
