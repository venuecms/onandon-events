import {
  coerceEventFilters,
  coerceUrlFilters,
  coordParam,
  FINITE_NUMBER_RE,
  tagParam,
} from '@onandon/events-contracts/primitives'
import type { FacetKind, FacetOption } from '@onandon/events-contracts'
import {
  locationText,
  queryTokens,
  tokenize,
  tokensMatchPrefixes,
} from './text.ts'
import type { EventFilters, EventLocation, LeanEvent } from './types.ts'

// Shared with the API's validation, or a link that survives navigation is one
// the API rejects.
export {
  coordParam,
  FINITE_NUMBER_RE,
  tagParam,
  usableCoords,
} from '@onandon/events-contracts/primitives'

// Nothing persists the default, so changing it changes every viewer's feed.
export const DEFAULT_RADIUS_KM = 100
// The grid index's bounding boxes must use the same sphere haversineKm does.
export const EARTH_RADIUS_KM = 6371

export function toggleTag(
  selected: readonly string[] | undefined,
  tag: string,
): string[] | undefined {
  const current = selected ?? []
  const key = tag.trim().toLowerCase()
  const rest = current.filter((t) => t.trim().toLowerCase() !== key)
  return tagParam(rest.length === current.length ? [...current, tag] : rest)
}

// `radius` among them: it sizes a location, and alone is a number nothing applies.
export const LOCATION_FILTER_KEYS = ['lat', 'lng', 'radius', 'city'] as const

// No coordinates: in a query string they are a home address in every shared link.
export function toUrlFilters(data: Record<string, unknown>): EventFilters {
  return coerceUrlFilters(data)
}

// Here rather than with the store so client code can import it.
export function toEventFilters(data: Record<string, unknown>): EventFilters {
  return coerceEventFilters(data)
}

// Geo is active only with both coordinates: `city` alone is a label.
export function hasActiveFilters(f: EventFilters): boolean {
  return Boolean(
    f.q ||
    f.location ||
    f.mode ||
    f.tag ||
    f.artist ||
    f.city ||
    (f.lat !== undefined && f.lng !== undefined),
  )
}

// Geo is one filter however many params express it.
export function activeFilterCount(f: EventFilters): number {
  return (
    (f.location ? 1 : 0) +
    (f.tag?.join(', ') ? 1 : 0) +
    (f.artist ? 1 : 0) +
    (f.mode ? 1 : 0) +
    (hasGeoCoords(f) ? 1 : 0) +
    (f.q ? 1 : 0)
  )
}

// Unlike hasActiveFilters, a stored city alone does not count.
export function hasSearchFilters(f: EventFilters): boolean {
  return hasActiveFilters(urlFilterPatch(f))
}

// `unknown`: this reads a raw, user-typed search on a hot path and must not
// throw. Arrays are excluded explicitly since `typeof [] === 'object'`.
export function carriesFilterParams(search: unknown): boolean {
  if (typeof search !== 'object' || search === null) return false
  if (Array.isArray(search)) return false
  return hasActiveFilters(toUrlFilters(search as Record<string, unknown>))
}

// A missing, zero or negative radius falls back instead of matching nothing.
export function effectiveRadiusKm(f: EventFilters): number {
  return explicitRadiusKm(f) ?? DEFAULT_RADIUS_KM
}

// One predicate for the circle searched and the radius persisted.
// Persisting the default would freeze today's value.
export function explicitRadiusKm(f: EventFilters): number | undefined {
  return f.radius !== undefined && f.radius > 0 ? f.radius : undefined
}

// Narrower than hasLocationParams, which also counts a bare city label.
export function hasGeoCoords(
  f: EventFilters,
): f is EventFilters & { lat: number; lng: number } {
  return f.lat !== undefined && f.lng !== undefined
}

export const RADIUS_OPTIONS = [10, 25, 50, 100, 250]

export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(a))
}

// The compose contract validates against the same pattern, so a writer never
// accepts a pin these readers drop.
const FINITE_NUMBER = new RegExp(FINITE_NUMBER_RE)

export function locationCoords(
  l: EventLocation,
): { lat: number; lng: number } | null {
  if (!l.latitude || !l.longitude) return null
  if (!FINITE_NUMBER.test(l.latitude) || !FINITE_NUMBER.test(l.longitude))
    return null
  const lat = Number(l.latitude)
  const lng = Number(l.longitude)
  // Redundant under the bounded grammar; a belt in case the regex and this drift.
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  return { lat, lng }
}

export { FACET_KINDS } from '@onandon/events-contracts/primitives'
export type { FacetKind, FacetOption } from '@onandon/events-contracts'

// The explicit undefined clears a stale city label.
export function geoFilterPatch(
  lat: number,
  lng: number,
  city?: string,
): { lat: number; lng: number; city: string | undefined } {
  return { lat: coordParam(lat), lng: coordParam(lng), city }
}

export function geoClearPatch(): {
  lat: undefined
  lng: undefined
  radius: undefined
  city: undefined
} {
  return { lat: undefined, lng: undefined, radius: undefined, city: undefined }
}

// Strips the store-owned location keys from a navigate patch.
export function urlFilterPatch(
  patch: Partial<EventFilters>,
): Partial<EventFilters> {
  const kept: Partial<EventFilters> = {}
  for (const [key, value] of Object.entries(patch)) {
    if ((LOCATION_FILTER_KEYS as readonly string[]).includes(key)) continue
    Object.assign(kept, { [key]: value })
  }
  return kept
}

/** A case rather than a string, so translation cannot change which icon shows. */
export type CityFilterLabel =
  { kind: 'city'; city: string } | { kind: 'nearMe' } | { kind: 'anywhere' }

// Coordinates with no city name are geolocation.
export function cityFilterLabel(f: EventFilters): CityFilterLabel {
  if (f.city) return { kind: 'city', city: f.city }
  return hasGeoCoords(f) ? { kind: 'nearMe' } : { kind: 'anywhere' }
}

export function cityFilterRoute(
  pathname: string,
  signedIn: boolean,
): '/' | '/events' | '/map' {
  if (pathname === '/map') return '/map'
  return pathname === '/' && signedIn ? '/' : '/events'
}

// Folded through tokenize so "Malmö" and "Malmo" key the same.
export function cityKey(value: string): string {
  const folded = tokenize(value).join(' ')
  // tokenize keeps only ASCII, so a non-Latin name would fold to nothing.
  return folded || value.trim().toLowerCase()
}

type CityAgg = { name: string; latSum: number; lngSum: number; n: number }

// All a picker's options are counted from, so the read behind one can leave the
// rest of the event in the database (pgFacetCandidates).
export type FacetCandidate = Pick<LeanEvent, 'tags' | 'locations' | 'artists'>

// Locality and coordinates often live in separate entries.
function collectCities(events: FacetCandidate[]): Map<string, CityAgg> {
  const cityAgg = new Map<string, CityAgg>()
  for (const e of events) {
    const eventCoords = e.locations.map(locationCoords).find(Boolean) ?? null
    const seenLocalities = new Set<string>()
    for (const l of e.locations) {
      const c = locationCoords(l) ?? eventCoords
      if (!l.locality || !c) continue
      const key = l.locality.toLowerCase()
      if (seenLocalities.has(key)) continue
      seenLocalities.add(key)
      const agg = cityAgg.get(key) ?? {
        name: l.locality,
        latSum: 0,
        lngSum: 0,
        n: 0,
      }
      agg.latSum += c.lat
      agg.lngSum += c.lng
      agg.n += 1
      cityAgg.set(key, agg)
    }
  }
  return cityAgg
}

function valueMatches(value: string, qTokens: string[]): boolean {
  return tokensMatchPrefixes(tokenize(value), qTokens)
}

export function facetValueMatches(value: string, q: string): boolean {
  return valueMatches(value, queryTokens(q))
}

function facetValuesOf(e: FacetCandidate, facet: FacetKind): string[] {
  if (facet === 'location') return e.locations.flatMap(locationText)
  if (facet === 'tag') return e.tags
  return (e.artists ?? []).map((a) => a.name)
}

export function collectFacetOptions(
  events: FacetCandidate[],
  facet: FacetKind,
  q: string,
  limit: number,
): FacetOption[] {
  const qTokens = queryTokens(q)
  const options: FacetOption[] = []
  if (facet === 'city') {
    for (const agg of collectCities(events).values()) {
      if (!valueMatches(agg.name, qTokens)) continue
      options.push({
        value: agg.name,
        count: agg.n,
        lat: agg.latSum / agg.n,
        lng: agg.lngSum / agg.n,
      })
    }
  } else {
    const counts = new Map<string, { value: string; count: number }>()
    for (const e of events) {
      const seen = new Set<string>()
      for (const v of facetValuesOf(e, facet)) {
        const key = v.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        const entry = counts.get(key) ?? { value: v, count: 0 }
        entry.count += 1
        counts.set(key, entry)
      }
    }
    for (const entry of counts.values()) {
      if (!valueMatches(entry.value, qTokens)) continue
      options.push(entry)
    }
  }
  return options
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
    .slice(0, limit)
}
