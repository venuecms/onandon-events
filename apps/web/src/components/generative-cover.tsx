import { useEffect, useState } from 'react'
import { claimPlaceholder } from '#/lib/placeholder/pool'
import { COVER_PRINT } from '#/lib/layout'
import { cn } from '#/lib/utils'
import type { CSSProperties } from 'react'

// One mask, two inks: the rest state prints in --ink-default (the grain's
// rule — the picker cannot tint it), the reveal in --foreground, which *is*
// the picked ink, so theme and dark-mode changes repaint with no new drawing.
const ART_REST = cn(COVER_PRINT, 'opacity-35')

// cn resolves the opacity conflicts last-wins, so this is COVER_PRINT's trio
// in the opposite direction. Held to 45: the header ink never inverts on
// this branch, so the drawing may not outweigh the text.
const ART_REVEAL = cn(
  COVER_PRINT,
  'opacity-0',
  'group-hover:opacity-45 group-active:opacity-45 group-has-focus-visible:opacity-45',
)

// Standing in both states, unlike the photo card's wash: there is no
// HEADER_INK inversion here, so the title needs its paper on reveal too. The
// via stop is not 0 — mid-card is where a wrapped title's last lines sit.
const ART_VEIL = cn(
  'absolute inset-0 -z-10',
  'bg-gradient-to-b from-background/85 via-background/35 to-background/30',
)

// Like riso-grain, this fails *opaque*: an unfetchable mask (a CSP omitting
// data:) paints the layer as a solid sheet — see the grain note in styles.css.
function maskedInk(mask: string, ink: string): CSSProperties {
  return {
    backgroundColor: ink,
    maskImage: `url("${mask}")`,
    maskSize: 'cover',
    maskPosition: 'center',
  }
}

// Mounted only in the card's coverless branch. Renders nothing on the server
// and on the hydration pass — the claim lands in an effect — so the SSR
// markup of an imageless card is unchanged by this feature.
export function GenerativeCover() {
  const [mask, setMask] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    void claimPlaceholder().then((url) => {
      if (live && url) setMask(url)
    })
    return () => {
      live = false
    }
  }, [])

  if (!mask) return null
  return (
    <>
      <div
        aria-hidden
        data-slot="generative-cover-rest"
        className={ART_REST}
        style={maskedInk(mask, 'var(--ink-default)')}
      />
      <div
        aria-hidden
        data-slot="generative-cover-reveal"
        className={ART_REVEAL}
        style={maskedInk(mask, 'var(--foreground)')}
      />
      <div aria-hidden data-slot="generative-cover-veil" className={ART_VEIL} />
    </>
  )
}
