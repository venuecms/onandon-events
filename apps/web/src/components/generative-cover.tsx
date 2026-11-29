import { useEffect, useState } from 'react'
import { claimPlaceholder } from '#/lib/placeholder/pool'
import { COVER_PRINT } from '#/lib/layout'
import { cn } from '#/lib/utils'
import type { CSSProperties } from 'react'

// cn turns COVER_PRINT's fade-out into a deepen; held to 45 so the drawing
// can't outweigh the text.
const ART_INK = cn(
  COVER_PRINT,
  'opacity-35',
  'group-hover:opacity-45 group-active:opacity-45 group-has-focus-visible:opacity-45',
)

// Standing in both states: with no HEADER_INK inversion, the title needs its
// paper on reveal too.
const ART_VEIL = cn(
  'absolute inset-0 -z-10',
  'bg-gradient-to-b from-background/85 via-background/35 to-background/30',
)

// Fails opaque: an unfetchable mask (a CSP omitting data:) paints a solid
// sheet.
function plateMask(mask: string): CSSProperties {
  return {
    maskImage: `url("${mask}")`,
    maskSize: 'cover',
    maskPosition: 'center',
  }
}

// Renders nothing until an effect claims it, so the SSR markup is unchanged.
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
