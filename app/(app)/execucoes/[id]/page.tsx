import type { Metadata } from "next"
import { ExecucaoCliente } from "@/components/app/execucao-cliente"

export const metadata: Metadata = { title: "Execução — Entrega CVM" }

export default async function ExecucaoPage({ params }: PageProps<"/execucoes/[id]">) {
  const { id } = await params
  return <ExecucaoCliente id={id} />
}
