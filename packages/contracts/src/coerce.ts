// The normalizations the input schemas are built from, in a module with no
// zod import of its own. A route's validateSearch wants only this half — the
// coercion never rejects an object, so parsing the result would be a schema
// run per navigation for an answer already known — while the server fns and
// apps/api take the schema, where validating is the point. Reached through
// `@onandon-events/contracts/primitives`, which is also what keeps zod out of the
// browser bundle.
//
// The types come from ./events as `import type`, which erases, so this stays
// side-effect free at runtime.
import { cleanParam, numberParam, tagParam } from './primitives.ts'
import type { EventFilters } from './events.ts'

// The filters a URL is allowed to carry: what the viewer was looking *for*.
// Where they were looking is not among them — coordinates in a query string
// are a home address in every shared link. This is every feed route's
// validateSearch, which is what makes the geo params unreadable from a URL
// rather than merely unwritten.
export function coerceUrlFilters(data: Record<string, unknown>): EventFilters {
  return {
    q: cleanParam(data.q),
    location: cleanParam(data.location),
    mode: cleanParam(data.mode),
    tag: tagParam(data.tag),
    artist: cleanParam(data.artist),
  }
}

// The whole filter set a feed read takes, URL half plus location.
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
