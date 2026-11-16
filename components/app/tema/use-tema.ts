"use client"

import * as React from "react"
import { CHAVE_TEMA, TEMA_PADRAO, validarTema, variaveisDoTema, type Tema } from "@/lib/tema/tema"

/*
 * Tema escolhido neste navegador: aplicado na hora (variáveis CSS em <html>), salvo no localStorage
 * e com histórico para desfazer. Mudanças seguidas em menos de 0,7 s (arrastar um controle) contam como uma só.
 */

let atual: Tema = TEMA_PADRAO
let carregado = false
const ouvintes = new Set<() => void>()
const historico: Tema[] = []
let ultimaMudanca = 0
let salvarTimer: ReturnType<typeof setTimeout> | undefined

function carregar() {
  if (carregado || typeof window === "undefined") return
  carregado = true
  try {
    const salvo = JSON.parse(localStorage.getItem(CHAVE_TEMA) ?? "null") as { tema?: unknown } | null
    if (salvo?.tema) atual = validarTema(salvo.tema)
  } catch {
    /* sem localStorage (aba anônima/bloqueado): fica o padrão */
  }
}

function aplicar(t: Tema) {
  const { vars, escuro, cartao } = variaveisDoTema(t)
  const r = document.documentElement
  // tokens de containers invertidos saem quando deixam de valer
  for (const k of [...r.style].filter((p) => p.startsWith("--c-") && !(p in vars))) r.style.removeProperty(k)
  if (cartao) r.dataset.cartao = cartao
  else delete r.dataset.cartao
  // transição suave só durante a troca (não pesa no resto do uso)
  r.classList.add("tema-transicao")
  window.clearTimeout((aplicar as { t?: number }).t)
  ;(aplicar as { t?: number }).t = window.setTimeout(() => r.classList.remove("tema-transicao"), 350)
  for (const [k, v] of Object.entries(vars)) r.style.setProperty(k, v)
  r.classList.toggle("dark", escuro)
  r.style.colorScheme = escuro ? "dark" : "light"
  clearTimeout(salvarTimer)
  salvarTimer = setTimeout(() => {
    try {
      localStorage.setItem(CHAVE_TEMA, JSON.stringify({ tema: t, vars, escuro, cartao }))
    } catch {
      /* sem localStorage: vale só nesta aba */
    }
  }, 150)
}

export function lerTema(): Tema {
  carregar()
  return atual
}

export function definirTema(novo: Tema | ((t: Tema) => Tema)) {
  carregar()
  const proximo = typeof novo === "function" ? novo(atual) : novo
  if (proximo === atual) return
  const agora = Date.now()
  if (agora - ultimaMudanca > 700) {
    historico.push(atual)
    if (historico.length > 50) historico.shift()
  }
  ultimaMudanca = agora
  atual = proximo
  aplicar(atual)
  ouvintes.forEach((f) => f())
}

export function desfazerTema(): boolean {
  const anterior = historico.pop()
  if (!anterior) return false
  atual = anterior
  ultimaMudanca = 0
  aplicar(atual)
  ouvintes.forEach((f) => f())
  return true
}

export const podeDesfazer = () => historico.length > 0

function ouvir(f: () => void) {
  ouvintes.add(f)
  return () => void ouvintes.delete(f)
}

export function useTema(): Tema {
  return React.useSyncExternalStore(ouvir, lerTema, () => TEMA_PADRAO)
}

/* ── cores usadas recentemente no seletor ── */

const CHAVE_RECENTES = "entrega-cvm:cores-recentes"

export function coresRecentes(): string[] {
  try {
    return (JSON.parse(localStorage.getItem(CHAVE_RECENTES) ?? "[]") as string[]).slice(0, 12)
  } catch {
    return []
  }
}

export function lembrarCor(hex: string) {
  try {
    const lista = [hex, ...coresRecentes().filter((c) => c !== hex)].slice(0, 12)
    localStorage.setItem(CHAVE_RECENTES, JSON.stringify(lista))
  } catch {
    /* sem localStorage */
  }
}
