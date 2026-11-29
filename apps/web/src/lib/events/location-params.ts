// Location is device state, never a search param. Old links still carry
// `?lat=`, a stranger's coordinates, so the location routes scrub them in
// beforeLoad, before anything renders or fetches.

import { redirect } from '@tanstack/react-router'
import { LOCATION_FILTER_KEYS } from './filter'

// Anyone can type this URL, so `unknown` in and no throwing.
function rawSearchObject(rawSearch: unknown): Record<string, unknown> | null {
  if (typeof rawSearch !== 'object' || rawSearch === null) return null
  return rawSearch as Record<string, unknown>
}

export function hasLocationParams(rawSearch: unknown): boolean {
  const raw = rawSearchObject(rawSearch)
  if (raw === null) return false
  return LOCATION_FILTER_KEYS.some((name) => raw[name] !== undefined)
}

// Keeps non-filter params (`?utm_source=`), which the validated search object lacks.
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

// Null when there is nothing to scrub; asking only for the result would loop the redirect.
export function scrubbedSearch(
  rawSearch: unknown,
): Record<string, unknown> | null {
  return hasLocationParams(rawSearch) ? withoutLocationParams(rawSearch) : null
}

// `replace`, or Back puts the coordinates back in the address bar.
export function scrubLocationParams(
  to: '/' | '/events' | '/map',
  rawSearch: unknown,
): void {
  const search = scrubbedSearch(rawSearch)
  if (search === null) return
  throw redirect({ to, search, replace: true })
}

export function locationParamScrub(to: '/events' | '/map') {
  return ({ location }: { location: { search: unknown } }): void =>
    scrubLocationParams(to, location.search)
}
