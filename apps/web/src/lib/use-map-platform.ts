import { detectMapPlatform } from '#/lib/map/links'
import { useHydrated } from '#/lib/use-hydrated'
import type { MapPlatform } from '#/lib/map/links'

// Its own module so map/links.ts stays pure and client-safe the way its
// sibling map/points.ts is — nothing that only wants addressLines (an ICS
// builder, a map popup caption, a venue page) should have to pull React in
// to get it. The other seven hooks in this app live at lib/use-*.ts too.

// The viewer's platform, or `null` until it can be known.
//
// Null rather than a 'web' default, which is the same choice useMediaQuery
// and useViewerTimeZone make: the SSR HTML is one document served to every
// device, so nothing device-specific can be baked into it, and "not yet
// known" is a state the caller has to handle rather than a guess that
// hydrates into a mismatch. A caller that only needs a destination can read
// it as 'web' — that is the answer two of the three platforms want, and a
// plain https link is the right thing to be stuck with if hydration never
// arrives. A caller deciding whether to open a new tab cannot, because 'web'
// is exactly what a phone would be mistaken for.
export function useMapPlatform(): MapPlatform | null {
  // Read during render, not in an effect: `navigator` does not change under a
  // running document, so there is no state to hold and no second render to
  // pay for — useHydrated is already the one subscription that flips this.
  if (!useHydrated()) return null
  return detectMapPlatform(navigator.userAgent, navigator.maxTouchPoints)
}
