import { useEffect, useState } from 'react'
import { claimPlaceholder } from '#/lib/placeholder/pool'
import { COVER_PRINT } from '#/lib/layout'
import { cn } from '#/lib/utils'
import type { CSSProperties } from 'react'

// One ink layer, in --foreground — the picked ink itself — so the speckle
// wears the theme at rest. cn resolves the reveal trio against COVER_PRINT's
// fade-out last-wins, turning it into a deepen; held to 45 so the drawing
// cannot outweigh the card's never-inverting text.
const ART_INK = cn(
  COVER_PRINT,
  'opacity-35',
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
function plateMask(mask: string): CSSProperties {
  return {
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
        data-slot="generative-cover-plate"
        className="absolute inset-0 -z-10"
        style={plateMask(mask)}
      >
        <div
          data-slot="generative-cover-ink"
          className={ART_INK}
          style={{ backgroundColor: 'var(--foreground)' }}
        />
      </div>
      <div aria-hidden data-slot="generative-cover-veil" className={ART_VEIL} />
    </>
  )
}
