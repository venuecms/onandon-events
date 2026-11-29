import type { EventLocation } from '@onandon/events-contracts'

// Coordinates often live in an anonymous entry, so the first named entry wins.
export function locationLabel(locations: EventLocation[]): string | null {
  for (const l of locations) {
    const parts = [l.name, l.locality, l.country].filter((v): v is string =>
      Boolean(v),
    )
    if (parts.length) return parts.join(', ')
  }
  return null
}
