import { connection } from "next/server";
import { HeroPersonalizado } from "@/components/app/tema/hero-personalizado";
import { BotaoPersonalizar } from "@/components/app/tema/personalizar";
import { carregarConfig } from "@/lib/config";

const SANS = "var(--font-geist-sans), 'Helvetica Neue', Arial, sans-serif";
const SERIF = "var(--font-instrument-serif), 'Times New Roman', serif";

export default async function Home() {
  await connection();
  const cfg = carregarConfig();

  return (
    <>
      <HeroPersonalizado
        theme="dark"
        themeToggle={false}
        darkBackground="#000000"
        // versões com fundo transparente (scripts/dev/recortar-fundo.ts): sobre preto puro o componente
        // usa o recorte; a imagem original, de fundo #111, ficaria toda preta ao ser "tingida" para #000
        src="/hero/escultura-recorte.webp"
        darkSrc="/hero/escultura-recorte.webp"
        mobileSrc="/hero/escultura-recorte-mobile.webp"
        mobileDarkSrc="/hero/escultura-recorte-mobile.webp"
        imageAlt="Escultura abstrata de filamentos e partículas"
        loadFonts={false}
        headingFont={SANS}
        bodyFont={SANS}
        accentFont={SERIF}
        brand="Entrega CVM"
        navLinks={[
          { label: "Painel", href: "/painel" },
          { label: "Execuções", href: "/execucoes" },
        ]}
        navCta={{ label: "Abrir painel", href: "/painel" }}
        eyebrow={`Auditoria de Lastro — ${cfg.trimestre.rotulo}`}
        headline={"Relatórios CVM,\nentregues sem planilha."}
        headlineAccent="entregues sem planilha."
        body="Fundos.NET para ID, Limine e Azumi. Monday e e-mail para Planner e Ativa. Cada PDF é conferido pelo CNPJ antes de sair, e cada entrega volta com protocolo."
        primaryCta={{ label: "Abrir painel", href: "/painel" }}
        secondaryCta={{ label: "Ver execuções", href: "/execucoes" }}
        hint="Passe o cursor pela forma"
        hintTouch="Toque na forma"
        backdropText="lastro"
      />
      {/* cores da escultura, fundo e palavra: Personalizar → Página inicial (vale para este navegador) */}
      <BotaoPersonalizar variante="flutuante" abaInicial="inicio" />
    </>
  );
}
