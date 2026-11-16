import type { Metadata } from "next"
import { PainelCliente } from "@/components/app/painel-cliente"

export const metadata: Metadata = { title: "Entrega" }

export default function PainelPage() {
  return <PainelCliente />
}
