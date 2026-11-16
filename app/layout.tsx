import type { Metadata } from "next"
import { Geist, Geist_Mono, Instrument_Serif } from "next/font/google"
import { TooltipProvider } from "@/components/ui/tooltip"
import { ToasterTema } from "@/components/app/tema/toaster-tema"
import { SCRIPT_TEMA } from "@/lib/tema/tema"
import "./globals.css"

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] })
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] })
const instrumentSerif = Instrument_Serif({
  variable: "--font-instrument-serif",
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
})

export const metadata: Metadata = {
  title: "Entrega",
  description: "Entrega dos informes trimestrais CVM: Fundos.NET, Monday e e-mail.",
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // suppressHydrationWarning: o script abaixo aplica o tema salvo em <html> antes do React hidratar
    <html
      lang="pt-BR"
      className={`dark ${geistSans.variable} ${geistMono.variable} ${instrumentSerif.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: SCRIPT_TEMA }} />
      </head>
      {/* sem bg-background: o fundo vem de --pagina-fundo (globals.css), que pode ser um gradiente */}
      <body className="flex min-h-full flex-col text-foreground">
        <TooltipProvider>{children}</TooltipProvider>
        <ToasterTema />
      </body>
    </html>
  )
}
