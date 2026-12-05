// The input normalizations with no zod import, reached through
// `@onandon/events-contracts/primitives` so route validateSearch keeps zod out of
// the browser.
import { cleanParam, gridCoord, numberParam, tagParam } from './primitives.ts'
import type { EventFilters } from './events.ts'

// On the grid from the moment it is read, so the circle searched and the cache
// key built from it are the same point.
function coordFilterParam(value: unknown): number | undefined {
  const n = numberParam(value)
  return n === undefined ? undefined : gridCoord(n)
}

// No coordinates: a location in a query string is a home address in every
// shared link.
export function coerceUrlFilters(data: Record<string, unknown>): EventFilters {
  return {
    q: cleanParam(data.q),
    location: cleanParam(data.location),
    mode: cleanParam(data.mode),
    tag: tagParam(data.tag),
    artist: cleanParam(data.artist),
  }
}

export function coerceEventFilters(
  data: Record<string, unknown>,
): EventFilters {
  return {
    ...coerceUrlFilters(data),
    lat: coordFilterParam(data.lat),
    lng: coordFilterParam(data.lng),
    radius: numberParam(data.radius),
    city: cleanParam(data.city),
  }
}
