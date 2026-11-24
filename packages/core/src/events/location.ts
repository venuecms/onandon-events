import type { EventLocation } from '@onandon-events/contracts'

// How a set of location entries is named in one line. The first entry that
// carries any of the three naming fields wins: coordinates often live in an
// entry of their own, so the first entry is frequently anonymous.
export function locationLabel(locations: EventLocation[]): string | null {
  for (const l of locations) {
    const parts = [l.name, l.locality, l.country].filter((v): v is string =>
      Boolean(v),
    )
    if (parts.length) return parts.join(', ')
  }
  return null
}
