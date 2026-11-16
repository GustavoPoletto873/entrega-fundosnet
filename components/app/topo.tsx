"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { cn } from "@/lib/utils"
import { BotaoPersonalizar } from "./tema/personalizar"

const LINKS = [
  { href: "/painel", rotulo: "Painel" },
  { href: "/execucoes", rotulo: "Execuções" },
]

export function Topo({ trimestre }: { trimestre: string }) {
  const pathname = usePathname()
  return (
    <header className="sticky top-0 z-30 border-b border-border/60 bg-background/80 backdrop-blur-md">
      <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-6 px-4 sm:px-6">
        <Link href="/" className="flex items-baseline gap-2 text-[15px] font-semibold tracking-tight">
          Entrega <span className="font-serif text-lg font-normal italic text-muted-foreground">CVM</span>
        </Link>
        <nav className="flex items-center gap-1">
          {LINKS.map((l) => {
            const ativo = pathname === l.href || pathname.startsWith(l.href + "/")
            return (
              <Link
                key={l.href}
                href={l.href}
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm transition-colors",
                  ativo ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {l.rotulo}
              </Link>
            )
          })}
        </nav>
        <span className="ml-auto hidden text-xs tracking-[0.12em] text-muted-foreground uppercase lg:inline">Auditoria de Lastro · {trimestre}</span>
        <div className="ml-auto lg:ml-0">
          <BotaoPersonalizar />
        </div>
      </div>
    </header>
  )
}
