import { useEffect, useState } from 'react'
import { claimPlaceholderPair } from '#/lib/placeholder/pool'
import { COVER_PRINT } from '#/lib/layout'
import { cn } from '#/lib/utils'
import type { CSSProperties } from 'react'

// Each plate is one mask in two inks: the rest state prints in --ink-default
// (the grain's rule — the picker cannot tint it), the reveal in --foreground,
// which *is* the picked ink, so theme and dark-mode changes repaint with no
// new drawing.
const ART_REST = cn(COVER_PRINT, 'opacity-35')

// cn resolves the opacity conflicts last-wins, so this is COVER_PRINT's trio
// in the opposite direction. Held to 45: the header ink never inverts on
// this branch, so the drawing may not outweigh the text.
const ART_REVEAL = cn(
  COVER_PRINT,
  'opacity-0',
  'group-hover:opacity-45 group-active:opacity-45 group-has-focus-visible:opacity-45',
)

// Plate b prints lighter, so the pair reads as one drawing with a shadow
// pass rather than twice the ink over the card's text.
const ART_REST_B = cn(COVER_PRINT, 'opacity-20')
const ART_REVEAL_B = cn(
  COVER_PRINT,
  'opacity-0',
  'group-hover:opacity-30 group-active:opacity-30 group-has-focus-visible:opacity-30',
)

// The plates drift through register and out the far side while one of the
// three reveal states holds, and are *paused* the rest of the time rather
// than dropped: no transition can carry a plate home from a removed
// animation — Chrome restyles it with none — so dropping it would jump the
// plate the whole travel the moment a pointer left.
const PLATE = 'absolute inset-0 -z-10'

// Both plates run the one keyframe pair, b backwards, so one set of offsets
// serves both and each plate pauses its first frame on its own rest offset.
// generative-cover-drift.test.ts holds that pairing against styles.css.
export const PLATES = {
  a: {
    shift: cn(
      PLATE,
      '-translate-x-1 translate-y-0.5',
      'motion-safe:animate-cover-drift motion-safe:paused',
      'motion-safe:group-hover:running',
      'motion-safe:group-active:running',
      'motion-safe:group-has-focus-visible:running',
    ),
    rest: ART_REST,
    reveal: ART_REVEAL,
  },
  b: {
    shift: cn(
      PLATE,
      'translate-x-1 -translate-y-0.5',
      'motion-safe:animate-cover-drift-reverse motion-safe:paused',
      'motion-safe:group-hover:running',
      'motion-safe:group-active:running',
      'motion-safe:group-has-focus-visible:running',
    ),
    rest: ART_REST_B,
    reveal: ART_REVEAL_B,
  },
} as const

// Standing in both states, unlike the photo card's wash: there is no
// HEADER_INK inversion here, so the title needs its paper on reveal too. The
// via stop is not 0 — mid-card is where a wrapped title's last lines sit.
const ART_VEIL = cn(
  'absolute inset-0 -z-10',
  'bg-gradient-to-b from-background/85 via-background/35 to-background/30',
)

// Like riso-grain, this fails *opaque*: an unfetchable mask (a CSP omitting
// data:) paints the layer as a solid sheet — see the grain note in styles.css.
// On the wrapper, not the ink layers, so each card holds one copy per plate
// of a multi-KB string instead of two.
function plateMask(mask: string): CSSProperties {
  return {
    maskImage: `url("${mask}")`,
    maskSize: 'cover',
    maskPosition: 'center',
  }
}

function Plate({ mask, slot }: { mask: string; slot: 'a' | 'b' }) {
  const { shift, rest, reveal } = PLATES[slot]
  return (
    <div
      aria-hidden
      data-slot={`generative-cover-plate-${slot}`}
      className={shift}
      style={plateMask(mask)}
    >
      <div
        data-slot="generative-cover-rest"
        className={rest}
        style={{ backgroundColor: 'var(--ink-default)' }}
      />
      <div
        data-slot="generative-cover-reveal"
        className={reveal}
        style={{ backgroundColor: 'var(--foreground)' }}
      />
    </div>
  )
}

// Mounted only in the card's coverless branch. Renders nothing on the server
// and on the hydration pass — the claims land in an effect — so the SSR
// markup of an imageless card is unchanged by this feature.
export function GenerativeCover() {
  const [masks, setMasks] = useState<string[]>([])

  useEffect(() => {
    let live = true
    // Each claim paints as it lands: plate a never waits for plate b, and a
    // dead claim costs only its own plate.
    const add = (url: string | null) => {
      if (live && url) setMasks((prev) => [...prev, url])
    }
    for (const claim of claimPlaceholderPair()) void claim.then(add)
    return () => {
      live = false
    }
  }, [])

  if (masks.length === 0) return null
  return (
    <>
      {masks.map((mask, i) => (
        <Plate key={i} mask={mask} slot={i === 0 ? 'a' : 'b'} />
      ))}
      <div aria-hidden data-slot="generative-cover-veil" className={ART_VEIL} />
    </>
  )
}
