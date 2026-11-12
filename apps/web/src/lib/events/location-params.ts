// The URLs this app did not write (VEN-1085).
//
// The location is device state now, not a search param: no navigation here
// produces `?lat=`, and a feed route's validateSearch does not read one (see
// toUrlFilters). What that leaves is every link written before the change —
// shared in a chat, bookmarked, indexed — each carrying the coordinates of
// whoever made it. Those cannot be honoured (the point of the change is that
// one person's whereabouts must not travel in a link) and must not be kept
// either: left in the address bar they are a leak the viewer did not make,
// one re-share away from the next one.
//
// So the three routes a location filters scrub them on arrival, in
// beforeLoad, before anything renders or fetches. This replaces the restore
// redirect that used to live here and did the opposite — it put the stored
// location *onto* the URL, which is how the coordinates got into shareable
// links in the first place.

import { redirect } from '@tanstack/react-router'
import { LOCATION_FILTER_KEYS } from './filter'

// The raw search of a URL anyone can type, so `unknown` in and no throwing:
// this runs on the highest-traffic paths in the app.
function rawSearchObject(rawSearch: unknown): Record<string, unknown> | null {
  if (typeof rawSearch !== 'object' || rawSearch === null) return null
  return rawSearch as Record<string, unknown>
}

export function hasLocationParams(rawSearch: unknown): boolean {
  const raw = rawSearchObject(rawSearch)
  if (raw === null) return false
  return LOCATION_FILTER_KEYS.some((name) => raw[name] !== undefined)
}

// The same URL with the location params dropped and everything else kept —
// `?q=`, `?tag=`, and the params that are not filters at all (`?utm_source=`),
// which the validated search object does not hold and rebuilding the query
// string from it alone would silently discard.
export function withoutLocationParams(
  rawSearch: unknown,
): Record<string, unknown> {
  const raw = rawSearchObject(rawSearch)
  if (raw === null) return {}
  const kept: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(raw)) {
    if ((LOCATION_FILTER_KEYS as readonly string[]).includes(name)) continue
    kept[name] = value
  }
  return kept
}

// The search to redirect to, or null when the URL carries no location and
// there is nothing to redirect for. The two questions as one, because asking
// only the second is a redirect loop — and because a route that has another
// redirect of its own (`/` forwards a filtered URL to All Events when the
// viewer is signed out) needs the stripped search as a *value*, so the
// location comes off in the same hop rather than in one after it.
export function scrubbedSearch(
  rawSearch: unknown,
): Record<string, unknown> | null {
  return hasLocationParams(rawSearch) ? withoutLocationParams(rawSearch) : null
}

// The scrub itself, or nothing when there is nothing to scrub. `replace` so
// the coordinates leave the history entry too — a Back onto the URL they came
// in on would otherwise put them back in the address bar and bounce forward
// again.
export function scrubLocationParams(
  to: '/' | '/events' | '/map',
  rawSearch: unknown,
): void {
  const search = scrubbedSearch(rawSearch)
  if (search === null) return
  throw redirect({ to, search, replace: true })
}

// The one-line wiring for the routes whose beforeLoad is nothing else.
export function locationParamScrub(to: '/events' | '/map') {
  return ({ location }: { location: { search: unknown } }): void =>
    scrubLocationParams(to, location.search)
}
