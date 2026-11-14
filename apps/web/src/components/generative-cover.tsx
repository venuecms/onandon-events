import { useEffect, useState } from 'react'
import { claimPlaceholder } from '#/lib/placeholder/pool'
import { cn } from '#/lib/utils'
import type { CSSProperties } from 'react'

// The generative cover for an imageless card (VEN-1121): one mask, two inks.
// The drawing is a PNG alpha mask over plain colour layers, so the rest state
// prints in --ink-default (the grain's rule: the picker cannot tint it) and
// the reveal prints in --foreground, which *is* the picked ink — theme and
// dark-mode changes repaint it with no new drawing.
//
// Same reveal trio as the photo treatment, same speed, and specifically not
// focus-within — see COVER_PHOTO in event-card.tsx.
const ART_LAYER = 'absolute inset-0 -z-10 transition-opacity duration-75'

const ART_REST = cn(
  ART_LAYER,
  'opacity-50',
  'group-hover:opacity-0 group-active:opacity-0 group-has-focus-visible:opacity-0',
)

const ART_REVEAL = cn(
  ART_LAYER,
  'opacity-0',
  'group-hover:opacity-60 group-active:opacity-60 group-has-focus-visible:opacity-60',
)

// A standing legibility wash: unlike a photo card the header ink never
// inverts here, so the title needs its paper in both states.
const ART_VEIL = cn(
  'absolute inset-0 -z-10',
  'bg-gradient-to-b from-background/80 via-background/0 to-background/30',
)

function maskedInk(mask: string, ink: string): CSSProperties {
  const url = `url("${mask}")`
  return {
    backgroundColor: ink,
    maskImage: url,
    maskSize: 'cover',
    maskPosition: 'center',
    WebkitMaskImage: url,
    WebkitMaskSize: 'cover',
    WebkitMaskPosition: 'center',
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
      if (live) setMask(url)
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
