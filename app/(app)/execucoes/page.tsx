import type { Metadata } from "next"
import { ExecucoesCliente } from "@/components/app/execucoes-cliente"

export const metadata: Metadata = { title: "Execuções — Entrega CVM" }

export default function ExecucoesPage() {
  return <ExecucoesCliente />
}
