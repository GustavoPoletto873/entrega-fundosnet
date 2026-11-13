import type { Metadata } from "next"
import { PainelCliente } from "@/components/app/painel-cliente"

export const metadata: Metadata = { title: "Painel — Entrega CVM" }

export default function PainelPage() {
  return <PainelCliente />
}
