import { after } from "next/server"

/*
 * Releituras em segundo plano do painel (quadro interno, boards EXT, conferência no Fundos.NET).
 *
 * Na Vercel a função congela assim que a resposta sai: uma promessa solta fica parada no meio (o painel mostrava
 * "carregando" para sempre e, ao descongelar, a conexão já tinha caído → "fetch failed"). `after` mantém a função
 * viva até a tarefa terminar. No computador (servidor sempre ligado) e na CLI ela simplesmente corre.
 */

type Tarefa = { promessa: Promise<void>; inicio: number }
const g = globalThis as unknown as { __segundoPlano?: Map<string, Tarefa> }
const tarefas = (g.__segundoPlano ??= new Map())

/** Tarefa mais velha que isso é considerada presa (instância congelada no meio) e pode ser disparada de novo. */
const PRESA_MS = 2 * 60_000

export function rodandoEmSegundoPlano(chave: string) {
  const t = tarefas.get(chave)
  return !!t && Date.now() - t.inicio < PRESA_MS
}

/** Dispara `fazer` sem esperar — uma por chave; se já houver uma rodando, não faz nada. */
export function emSegundoPlano(chave: string, fazer: () => Promise<void>) {
  if (rodandoEmSegundoPlano(chave)) return
  const tarefa: Tarefa = { inicio: Date.now(), promessa: Promise.resolve() }
  tarefa.promessa = fazer()
    .catch(() => {})
    .finally(() => {
      if (tarefas.get(chave) === tarefa) tarefas.delete(chave)
    })
  tarefas.set(chave, tarefa)
  try {
    after(() => tarefa.promessa)
  } catch {
    /* fora de uma requisição (CLI): só deixa correr */
  }
}
