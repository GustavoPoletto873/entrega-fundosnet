import { connection } from "next/server"
import { Topo } from "@/components/app/topo"
import { carregarConfig } from "@/lib/config"

export default async function AppLayout({ children }: LayoutProps<"/">) {
  await connection()
  const cfg = carregarConfig()
  return (
    <div className="flex min-h-svh flex-col">
      <Topo trimestre={cfg.trimestre.rotulo} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">{children}</main>
    </div>
  )
}
