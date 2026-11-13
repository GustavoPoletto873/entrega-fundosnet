"use client"

import * as React from "react"

async function buscarJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: "no-store" })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error((j as { erro?: string }).erro || `HTTP ${r.status}`)
  return j as T
}

/**
 * Busca `url` ao montar, quando `recarregar()` é chamado e, se `intervaloMs(dados)` devolver um número,
 * periodicamente (ex.: só enquanto há execução rodando).
 */
export function useDadosAoVivo<T>(url: string, intervaloMs: (dados: T | null) => number | null) {
  const [estado, setEstado] = React.useState<{ dados: T | null; erro: string | null; carregando: boolean }>({
    dados: null,
    erro: null,
    carregando: true,
  })
  const [versao, setVersao] = React.useState(0)
  /** sufixo de query usado só na próxima busca (ex.: "?forcar=1") */
  const extra = React.useRef("")

  React.useEffect(() => {
    let vivo = true
    const u = url + extra.current
    extra.current = ""
    buscarJson<T>(u).then(
      (dados) => vivo && setEstado({ dados, erro: null, carregando: false }),
      (e) => vivo && setEstado((s) => ({ ...s, erro: e instanceof Error ? e.message : String(e), carregando: false }))
    )
    return () => {
      vivo = false
    }
  }, [url, versao])

  const ms = intervaloMs(estado.dados)
  React.useEffect(() => {
    if (!ms) return
    // não consulta com a aba escondida; ao voltar para a aba, atualiza na hora
    const t = setInterval(() => document.visibilityState === "visible" && setVersao((v) => v + 1), ms)
    const aoVoltar = () => document.visibilityState === "visible" && setVersao((v) => v + 1)
    document.addEventListener("visibilitychange", aoVoltar)
    return () => {
      clearInterval(t)
      document.removeEventListener("visibilitychange", aoVoltar)
    }
  }, [ms])

  const recarregar = React.useCallback((sufixo = "") => {
    extra.current = sufixo
    setEstado((s) => ({ ...s, carregando: true }))
    setVersao((v) => v + 1)
  }, [])

  return { ...estado, recarregar }
}
