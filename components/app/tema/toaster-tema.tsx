"use client"

import { Toaster } from "@/components/ui/sonner"
import { base } from "@/lib/tema/tema"
import { useTema } from "./use-tema"

/** Avisos (toasts) claros ou escuros conforme a base do tema escolhido. */
export function ToasterTema() {
  const tema = useTema()
  return <Toaster theme={base(tema.base).escuro ? "dark" : "light"} position="bottom-right" />
}
