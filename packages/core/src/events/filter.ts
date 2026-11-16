import {
  coerceEventFilters,
  coerceUrlFilters,
  coordParam,
  tagParam,
} from '@atoll/contracts/primitives'
import type { FacetKind, FacetOption } from '@atoll/contracts'
import {
  locationText,
  queryTokens,
  tokenize,
  tokensMatchPrefixes,
} from './text.ts'
import type { EventFilters, EventLocation, LeanEvent } from './types.ts'

// The param coercions and the two filter readers below are @atoll/contracts':
// a feed route's validateSearch and the API's own validation have to be the
// same rule, or a link that survives a navigation is one the API rejects.
export { coordParam, tagParam, usableCoords } from '@atoll/contracts/primitives'

// The circle a viewer who never touched the radius searches. Nothing persists
// the default (see explicitRadiusKm), so this number alone is every located
// feed's first impression, and changing it changes for every viewer at once.
export const DEFAULT_RADIUS_KM = 100
// Exported so the grid index derives its bounding boxes from the same sphere
// haversineKm measures on: a covering computed against a different radius would
// be short by the difference and lose matches at the boundary.
export const EARTH_RADIUS_KM = 6371

// Added if it wasn't selected, removed if it was.
export function toggleTag(
  selected: readonly string[] | undefined,
  tag: string,
): string[] | undefined {
  const current = selected ?? []
  const key = tag.trim().toLowerCase()
  const rest = current.filter((t) => t.trim().toLowerCase() !== key)
  return tagParam(rest.length === current.length ? [...current, tag] : rest)
}

// Every key the location occupies in a filter set — also every param name a URL
// written before VEN-1085 spread it across. `radius` among them: it sizes a
// location, so on its own it is a number nothing applies.
export const LOCATION_FILTER_KEYS = ['lat', 'lng', 'radius', 'city'] as const

// The filters a URL is allowed to carry: what the viewer was looking *for*.
// Where they were looking is not among them — coordinates in a query string are
// a home address in every shared link. This is every feed route's
// validateSearch, which is what makes the geo params unreadable from a URL
// rather than merely unwritten.
export function toUrlFilters(data: Record<string, unknown>): EventFilters {
  return coerceUrlFilters(data)
}

// The whole filter set a feed read takes, URL half plus location. Here rather
// than in functions.ts so client code can import it without dragging the store
// into the browser bundle.
export function toEventFilters(data: Record<string, unknown>): EventFilters {
  return coerceEventFilters(data)
}

// Shared so the filter bar, the result summary and the empty-state copy can't
// disagree about what "filtered" means. Geo counts as active once both
// coordinates are present — `city` alone is a label, and `radius` alone
// nothing.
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

// How many of the feed's filters narrow this request, for the latency and
// `events filtered` reports. Geo is one filter however many params express it,
// and an empty tag array narrows nothing — the same reading filterProperties
// publishes, which is why both go through this.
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

// Whether the viewer went looking *for* something, as opposed to only telling
// the app where they are. Feeds read their filters located, so hasActiveFilters
// above answers yes for every viewer with a stored city — wrong for copy about
// setup.
export function hasSearchFilters(f: EventFilters): boolean {
  return hasActiveFilters(urlFilterPatch(f))
}

// Whether a URL asks for a filtered feed. `/` was All Events until For You took
// the landing slot, and links to `/?tag=drone` outlive the move. Through
// toUrlFilters, so a legacy link's `?lat=` is not a filter here. `unknown` on
// purpose: this reads the raw search of a URL anyone can type, on the
// highest-traffic path in the app, where throwing is not an option. The array
// has to be excluded explicitly — `typeof [] === 'object'`, and the coercion
// would read `['tag'].q` as undefined and call the URL unfiltered, which is
// the right answer by luck rather than by rule.
export function carriesFilterParams(search: unknown): boolean {
  if (typeof search !== 'object' || search === null) return false
  if (Array.isArray(search)) return false
  return hasActiveFilters(toUrlFilters(search as Record<string, unknown>))
}

// Not always the one in the URL: the coordinates are the filter and the radius
// only sizes it, so a missing, zero or negative value falls back instead of
// matching nothing. Reading `f.radius` for display labelled `?radius=0` "0 km".
export function effectiveRadiusKm(f: EventFilters): number {
  return explicitRadiusKm(f) ?? DEFAULT_RADIUS_KM
}

// effectiveRadiusKm asks "what size is the circle", this asks "did they choose
// it", and one predicate answers both so the circle searched and the radius
// persisted cannot disagree. Persisting the default would freeze today's value.
export function explicitRadiusKm(f: EventFilters): number | undefined {
  return f.radius !== undefined && f.radius > 0 ? f.radius : undefined
}

// The gate for everything that needs a circle to exist, narrower than
// hasLocationParams, which also counts a bare city label. A type predicate, so
// the sites that read the pair keep their narrowing from the same gate.
export function hasGeoCoords(
  f: EventFilters,
): f is EventFilters & { lat: number; lng: number } {
  return f.lat !== undefined && f.lng !== undefined
}

// What the radius picker offers, beside the location it sizes in the top bar.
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

// What the store and the map accept as a coordinate string: the grammar
// Number() and a SQL ::float8 cast agree on, minus the exotica Number() alone
// admits. Kept as pattern source because the pg reader embeds it in a POSIX `~`
// match, and the digit counts are bounded so every accepted string casts to
// float8 without overflow or underflow — '1e999' and '1e200000' aborted the
// statement.
export const FINITE_NUMBER_RE = String.raw`^[ \t]*[+-]?([0-9]{1,60}(\.[0-9]{0,60})?|\.[0-9]{1,60})([eE][+-]?[0-9]{1,2})?[ \t]*$`
const FINITE_NUMBER = new RegExp(FINITE_NUMBER_RE)

// Exported so the map projection reads coordinates off a record by exactly the
// same rule the geo filter does (lib/map/points.ts adds the range checks).
export function locationCoords(
  l: EventLocation,
): { lat: number; lng: number } | null {
  if (!l.latitude || !l.longitude) return null
  if (!FINITE_NUMBER.test(l.latitude) || !FINITE_NUMBER.test(l.longitude))
    return null
  const lat = Number(l.latitude)
  const lng = Number(l.longitude)
  // Redundant under the bounded grammar, kept as the belt in case the regex and
  // this gate ever drift.
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  return { lat, lng }
}

// The enum facetRequestInputSchema validates against, so a facet added to one
// and not the other cannot compile here and 400 at the endpoint. `count` on an
// option is how many of the scanned events carry the value; cities also carry
// the coordinates the geo filter needs.
export { FACET_KINDS } from '@atoll/contracts/primitives'
export type { FacetKind, FacetOption } from '@atoll/contracts'

// The one shape for "where", so the store's restore, the welcome screen's
// region step and the map's own grant cannot drift. `city` is the display label
// travelling with the coordinates; the explicit undefined clears a stale one.
export function geoFilterPatch(
  lat: number,
  lng: number,
  city?: string,
): { lat: number; lng: number; city: string | undefined } {
  return { lat: coordParam(lat), lng: coordParam(lng), city }
}

// geoFilterPatch's clear-side counterpart, which every control that drops a
// location reports, so none can forget a key. Not a URL patch — the keys live
// in the store — but still the change the filters undergo.
export function geoClearPatch(): {
  lat: undefined
  lng: undefined
  radius: undefined
  city: undefined
} {
  return { lat: undefined, lng: undefined, radius: undefined, city: undefined }
}

// What a navigate may take out of a filter patch: everything the URL owns. A
// patch of the location alone leaves nothing to navigate to, since the store
// write has already changed the filters. The gate that matters is
// validateSearch, which would drop these keys on the way in regardless; this is
// the half that keeps them from being *written*.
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

/**
 * What the top bar's location control is showing, as a case rather than a string.
 * It used to return the words and the header compared them against
 * `NEAR_ME_LABEL`, so translating them would have changed which icon a
 * non-English viewer got. `city` stays a string: it is a record value, not copy.
 */
export type CityFilterLabel =
  { kind: 'city'; city: string } | { kind: 'nearMe' } | { kind: 'anywhere' }

// Coordinates with no city name are geolocation: geoFilterPatch only names a
// city that was picked.
export function cityFilterLabel(f: EventFilters): CityFilterLabel {
  if (f.city) return { kind: 'city', city: f.city }
  return hasGeoCoords(f) ? { kind: 'nearMe' } : { kind: 'anywhere' }
}

// Where a location picked in the top bar is searched: the feed being looked at
// if this page has one, otherwise all events.
export function cityFilterRoute(
  pathname: string,
  signedIn: boolean,
): '/' | '/events' | '/map' {
  if (pathname === '/map') return '/map'
  return pathname === '/' && signedIn ? '/' : '/events'
}

// Folded through tokenize, because that is what decided they both match the
// query: lowercasing alone calls "Malmö" and "Malmo" different cities, so a
// curated city and the store's ASCII spelling would both be listed.
export function cityKey(value: string): string {
  const folded = tokenize(value).join(' ')
  // tokenize keeps only ASCII letters and digits, so a name written entirely in
  // another script folds to nothing and every such name would key the same.
  // Those fall back to the name itself, case-folded.
  return folded || value.trim().toLowerCase()
}

type CityAgg = { name: string; latSum: number; lngSum: number; n: number }

// An event's locality and its coordinates often live in separate location
// entries, so each locality falls back to the first coordinates on the event.
function collectCities(events: LeanEvent[]): Map<string, CityAgg> {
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

// Same as-you-type semantics as event search (tokensMatchPrefixes), applied to
// one facet value.
function valueMatches(value: string, qTokens: string[]): boolean {
  return tokensMatchPrefixes(tokenize(value), qTokens)
}

// Exported so a merged picker list can re-apply it to options that were matched
// against an earlier keystroke.
export function facetValueMatches(value: string, q: string): boolean {
  return valueMatches(value, queryTokens(q))
}

// Locations go through locationText, so the picker offers exactly the fields
// the location filter matches.
function facetValuesOf(e: LeanEvent, facet: FacetKind): string[] {
  if (facet === 'location') return e.locations.flatMap(locationText)
  if (facet === 'tag') return e.tags
  return (e.artists ?? []).map((a) => a.name)
}

// Deduped case-insensitively (first spelling seen wins), counted per event, and
// ranked by count so the most common matches surface first.
export function collectFacetOptions(
  events: LeanEvent[],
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
      // Dedupe case-insensitively per event, so each event counts a value at
      // most once however many fields repeat it.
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
