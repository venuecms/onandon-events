// The input normalizations with no zod import, reached through
// `@onandon/events-contracts/primitives` so route validateSearch keeps zod out of
// the browser.
import { cleanParam, numberParam, tagParam } from './primitives.ts'
import type { EventFilters } from './events.ts'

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
    lat: numberParam(data.lat),
    lng: numberParam(data.lng),
    radius: numberParam(data.radius),
    city: cleanParam(data.city),
  }
}
