"use client"

import * as React from "react"
import SculptureHero, { type SculptureHeroProps } from "@/components/ui/liquid-sculpture-hero"
import { desenharPintura, pinturaCss } from "@/lib/tema/pintura"
import { useTema } from "./use-tema"

/** Página inicial com as cores escolhidas em Personalizar → Página inicial (escultura, fundo, palavra, destaque). */
export function HeroPersonalizado(props: SculptureHeroProps) {
  const { landing } = useTema()
  const { escultura } = landing
  // função estável: o motor só repinta a textura quando a pintura muda
  const tint = React.useMemo(() => (escultura ? (ctx: CanvasRenderingContext2D, w: number, h: number) => desenharPintura(ctx, escultura, w, h) : null), [escultura])
  return (
    <SculptureHero
      {...props}
      darkBackground={landing.fundo ?? props.darkBackground}
      accentColor={landing.destaque ?? props.accentColor}
      backdropColor={landing.palavra ? pinturaCss(landing.palavra) : props.backdropColor}
      tint={tint}
      tintMix={landing.intensidade}
    />
  )
}
