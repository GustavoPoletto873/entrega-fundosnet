"use client"

import * as React from "react"
import type { Painel } from "@/lib/servico"
import { estadoDrive, iniciarDrive, ouvirDrive, type EstadoDrive } from "./drive"
import { listaNuvem, ouvirExecucoes, retratoDoDrive, versaoExecucoes } from "./runner"

const DESCONECTADO: EstadoDrive = { tipo: "desconectado" }

async function buscar(url: string, corpo?: unknown): Promise<Painel> {
  const r = await fetch(url, corpo ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo), cache: "no-store" } : { cache: "no-store" })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error((j as { erro?: string }).erro || `HTTP ${r.status}`)
  return j as Painel
}

/** No app publicado, as execuções são deste navegador: entram no painel no lugar do histórico do servidor. */
function comExecucoesDaAba(p: Painel): Painel {
  const lista = listaNuvem()
  return {
    ...p,
    emAndamento: lista.filter((j) => j.status === "rodando"),
    historico: lista.slice(0, 30),
    administradoras: p.administradoras.map((a) => ({ ...a, ultimas: lista.filter((j) => j.administradora === a.id).slice(0, 4) })),
  }
}

/**
 * Publicado, cada atualização pode cair numa instância nova do servidor, que ainda não leu o quadro interno nem
 * conferiu o Fundos.NET ("carregando", tudo zero). Nesse caso fica a leitura anterior, em vez de piscar.
 */
function manterLeituras(anterior: Painel | null, novo: Painel): Painel {
  if (!anterior) return novo
  return {
    ...novo,
    administradoras: novo.administradoras.map((a) => {
      const antes = anterior.administradoras.find((x) => x.id === a.id)
      if (!antes) return a
      return {
        ...a,
        interno: a.interno && !a.interno.atualizadoEm && antes.interno?.atualizadoEm ? { ...antes.interno, carregando: a.interno.carregando } : a.interno,
        // a conferência anterior só vale se a pasta "a enviar" não mudou
        fnet:
          a.fnet && !a.fnet.verificadoEm && antes.fnet?.verificadoEm && a.totalAEnviar === antes.totalAEnviar
            ? { ...antes.fnet, verificando: a.fnet.verificando }
            : a.fnet,
      }
    }),
  }
}

/**
 * Painel ao vivo. No computador: GET /api/painel (o servidor lê o Drive).
 * Publicado: o navegador lê as pastas do Drive conectado e manda o retrato (POST).
 */
export function usePainel() {
  const drive = React.useSyncExternalStore(ouvirDrive, estadoDrive, () => DESCONECTADO)
  const versaoExec = React.useSyncExternalStore(ouvirExecucoes, versaoExecucoes, () => 0)
  const [estado, setEstado] = React.useState<{ dados: Painel | null; erro: string | null; carregando: boolean }>({ dados: null, erro: null, carregando: true })
  const [versao, setVersao] = React.useState(0)
  const extra = React.useRef("")
  const nuvem = estado.dados?.nuvem ?? false

  React.useEffect(() => {
    void iniciarDrive()
  }, [])

  React.useEffect(() => {
    let vivo = true
    const sufixo = extra.current
    extra.current = ""
    ;(async () => {
      if (nuvem && drive.tipo === "conectado") return buscar(`/api/painel${sufixo}`, { retrato: await retratoDoDrive() })
      return buscar(`/api/painel${sufixo}`)
    })().then(
      (dados) => vivo && setEstado((s) => ({ dados: manterLeituras(s.dados, dados), erro: null, carregando: false })),
      (e) => vivo && setEstado((s) => ({ ...s, erro: e instanceof Error ? e.message : String(e), carregando: false }))
    )
    return () => {
      vivo = false
    }
  }, [versao, nuvem, drive.tipo])

  const dados = React.useMemo(() => (estado.dados?.nuvem ? comExecucoesDaAba(estado.dados) : estado.dados), [estado.dados, versaoExec]) // eslint-disable-line react-hooks/exhaustive-deps

  // ao vivo: no computador 10 s (4 s com execução); publicado, cada atualização relê o Drive: 20 s (8 s com execução)
  const rodando = !!dados?.emAndamento.length
  const ms = nuvem ? (rodando ? 8000 : 20_000) : rodando ? 4000 : 10_000
  React.useEffect(() => {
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

  return { dados, erro: estado.erro, carregando: estado.carregando, recarregar, drive, nuvem }
}
