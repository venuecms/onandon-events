import { cleanParam, numberParam } from '#/lib/search'
import {
  MAX_PREFIX,
  locationText,
  matchesQuery,
  queryTokens,
  tokenize,
  tokensMatchPrefixes,
} from './text'
import type { EventFilters, EventLocation, VenueEvent } from './types'

export const DEFAULT_RADIUS_KM = 50
// Exported so the grid index derives its bounding boxes from the same sphere
// haversineKm measures on — a covering computed against a different radius
// would be short by the difference, and lose matches at the boundary.
export const EARTH_RADIUS_KM = 6371

// The single normalizer for filter params, shared by the route's
// validateSearch and the server fn's validator. It lives here (not in
// functions.ts) so client code can import it without dragging the redis
// store into the browser bundle — see client-safe-imports.test.ts.
export function toEventFilters(data: Record<string, unknown>): EventFilters {
  return {
    q: cleanParam(data.q),
    location: cleanParam(data.location),
    mode: cleanParam(data.mode),
    tag: cleanParam(data.tag),
    artist: cleanParam(data.artist),
    lat: numberParam(data.lat),
    lng: numberParam(data.lng),
    radius: numberParam(data.radius),
    city: cleanParam(data.city),
  }
}

// Whether any filter is narrowing the feed. Shared so the filter bar, the
// result summary, and the empty-state copy can't disagree about what
// "filtered" means. Geo counts as active once both coordinates are present —
// `city` alone is a label for them, and `radius` alone does nothing.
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

// Whether the URL carries any filter param at all, narrowing or not. This is
// the Clear button's question, and a wider one than hasActiveFilters: a
// half-specified `?lat=52.5` or an orphaned `?radius=250` narrows nothing, so
// the copy is right to call the feed unfiltered — but with no Clear button
// offered the param rides along on every later navigation, and a stale radius
// then silently resizes the next "Near me" search.
export function hasFilterParams(f: EventFilters): boolean {
  return (
    hasActiveFilters(f) ||
    f.lat !== undefined ||
    f.lng !== undefined ||
    f.radius !== undefined
  )
}

// Whether a URL belongs to the All Events feed by virtue of what it carries.
// `/` was that feed until For You took the landing slot (VEN-975), and links to
// `/?tag=drone` outlive the move — in bookmarks, in shared URLs, and in
// anything the app itself published. For You takes no filter params, so a
// filtered `/` has to carry on to /events rather than land on a feed that
// ignores it.
//
// `unknown` on purpose: this reads the raw search of a URL anyone can type, on
// the highest-traffic path in the app, where throwing is not an option.
export function carriesFilterParams(search: unknown): boolean {
  if (typeof search !== 'object' || search === null) return false
  return hasFilterParams(toEventFilters(search as Record<string, unknown>))
}

// The radius actually applied, which is not always the one in the URL: the
// coordinates are the filter and the radius only sizes it, so a missing,
// zero, or negative value falls back instead of matching nothing. Shared so
// the radius the filter bar displays is the radius the feed used — reading
// `f.radius` directly for display labelled `?radius=0` as "within 0 km".
export function effectiveRadiusKm(f: EventFilters): number {
  return f.radius && f.radius > 0 ? f.radius : DEFAULT_RADIUS_KM
}

// 'all' is the pickers' clear-the-filter sentinel; filterEvents ignores it,
// so a caller deciding whether a filter is active has to as well.
function active(value: string | undefined): boolean {
  return Boolean(value && value !== 'all')
}

// Whether the store's indexes decide these filters *exactly*, so the
// narrowed candidate set is already the match set: the page is its first
// slice and the match count is its size, with no payload read beyond the
// page itself.
//
// Everything else is still served from the indexes — the candidates just
// come back as a superset that only a payload can narrow, which the store's
// streaming filter does a window at a time. Being on the inexact side of
// this line costs reads and an exact `matched`, never correctness.
//
//  - `q` and `tag` are exact through the token-prefix and tag sets, except
//    for a query token longer than the index's prefix length: that one was
//    truncated for the lookup, so it over-matches. `q` is also payload-only
//    until the prefix index has been rebuilt, which is a stronger condition
//    than "built": a half-refilled set under-matches, and under-matching is
//    what no downstream filter can repair.
//  - `mode` is exact once the facet indexes are built (a set per value of a
//    three-value lexicon enum), and payload-dependent until then.
//  - `artist` narrows through a set per name, but only as a superset: the
//    extras sidecar wins over the record's own artists at read time (see
//    mergeArtists), while the index holds the union of both.
//  - the geo pair narrows through grid cells, which cover more than the
//    circle they approximate by construction (see geo.ts).
//  - `location` matches a substring, which no prefix index can decide, so it
//    stays payload-only.
//
// `city` is excluded on purpose: it is the label that travels with lat/lng
// for display, and filterEvents never reads it.
// Both index-state flags are required rather than defaulted: `true` is the
// unsafe value for either (it claims a page is the whole match set), so a
// caller that forgot one would silently serve an undercounted `matchedExact`
// page instead of failing to compile.
export function isExactlyIndexed(
  f: EventFilters,
  facetsIndexed: boolean,
  textIndexed: boolean,
): boolean {
  if (active(f.location) || active(f.artist)) return false
  if (f.lat !== undefined && f.lng !== undefined) return false
  if (active(f.mode) && !facetsIndexed) return false
  const q = f.q?.trim()
  if (q && !textIndexed) return false
  if (q && queryTokens(q).some((t) => t.length > MAX_PREFIX)) return false
  return true
}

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

// What both store legs accept as a coordinate string: plain decimal with an
// optional exponent — the grammar Number() and a SQL ::float8 cast agree on —
// minus the exotica Number() alone would admit ('0x1A', 'Infinity'). Kept as
// pattern source because the pg reader embeds it in a POSIX `~` match; the
// constructs used (anchors, space/tab, bracket classes, bounded repeats)
// mean the same in both engines — \s deliberately does NOT appear, because
// JS folds Unicode whitespace where a C-locale Postgres folds ASCII only.
//
// The digit counts are bounded so every accepted string casts to float8
// without overflow OR underflow: ≤60 mantissa digits with a ≤2-digit
// exponent keeps the magnitude inside [1e-160, 1e160], well within float8's
// normal range — where the unbounded grammar admitted '1e999' (float8
// overflow), '1e-999' (float8 underflow *error* in pg, a finite 0 to JS),
// and '1e200000' (overflows even ::numeric), each of which aborted the
// statement the guard exists to protect. Absurdly generous for coordinates
// measured in degrees; past the bounds a value reads as coordinate-less on
// both legs. Gate and regex live together so the JS and SQL geo filters
// cannot drift apart again.
export const FINITE_NUMBER_RE = String.raw`^[ \t]*[+-]?([0-9]{1,60}(\.[0-9]{0,60})?|\.[0-9]{1,60})([eE][+-]?[0-9]{1,2})?[ \t]*$`
const FINITE_NUMBER = new RegExp(FINITE_NUMBER_RE)

// One location entry's coordinates, or null when it carries none that
// parse. Exported so the map projection reads coordinates off a record by
// exactly the same rule the geo filter does (see lib/map/points.ts, which
// adds the range checks a renderer needs on top).
export function locationCoords(
  l: EventLocation,
): { lat: number; lng: number } | null {
  if (!l.latitude || !l.longitude) return null
  if (!FINITE_NUMBER.test(l.latitude) || !FINITE_NUMBER.test(l.longitude))
    return null
  const lat = Number(l.latitude)
  const lng = Number(l.longitude)
  // Redundant under the bounded grammar (every accepted string parses
  // finite), kept as the belt in case the regex and this gate ever drift.
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  return { lat, lng }
}

export function filterEvents(
  events: VenueEvent[],
  f: EventFilters,
): VenueEvent[] {
  const q = f.q?.trim()
  const location =
    f.location && f.location !== 'all' ? f.location.toLowerCase() : null
  const mode = f.mode && f.mode !== 'all' ? f.mode.toLowerCase() : null
  const tag = f.tag && f.tag !== 'all' ? f.tag.toLowerCase() : null
  const artist = f.artist && f.artist !== 'all' ? f.artist.toLowerCase() : null

  const lat = f.lat
  const lng = f.lng
  const near = lat !== undefined && lng !== undefined
  const radiusKm = effectiveRadiusKm(f)

  return events.filter((e) => {
    if (mode && (e.mode ?? '').toLowerCase() !== mode) return false
    if (tag) {
      const hasTag = e.tags.some((t) => t.toLowerCase() === tag)
      if (!hasTag) return false
    }
    if (artist) {
      const hasArtist = (e.artists ?? []).some(
        // Trimmed to match the SQL leg, whose artist_names columns are built
        // from the trimmed names (text.ts artistNames).
        (a) => a.name.trim().toLowerCase() === artist,
      )
      if (!hasArtist) return false
    }
    if (location) {
      const hasLoc = e.locations.some((l) =>
        locationText(l).some((v) => v.toLowerCase().includes(location)),
      )
      if (!hasLoc) return false
    }
    if (near) {
      const within = e.locations.some((l) => {
        const c = locationCoords(l)
        if (!c) return false
        return haversineKm(lat, lng, c.lat, c.lng) <= radiusKm
      })
      if (!within) return false
    }
    if (q && !matchesQuery(e, q)) return false
    return true
  })
}

export type FacetKind = 'location' | 'tag' | 'artist' | 'city'

export const FACET_KINDS: readonly FacetKind[] = [
  'location',
  'tag',
  'artist',
  'city',
]

// One selectable value in a type-ahead facet picker. `count` is how many of
// the scanned events carry the value; cities also carry the coordinates the
// geo filter needs.
export type FacetOption = {
  value: string
  count: number
  lat?: number
  lng?: number
}

// Coordinates go into the URL at fixed precision — enough to place a venue
// to ~10 m, short enough to keep a shared link readable, and stable enough
// that a selected city can be recognized again from the params alone.
export function coordParam(n: number): number {
  return Number(n.toFixed(4))
}

// The one answer to "can these coordinates be used as a location": inside
// WGS84 bounds (maplibre throws outside them) and not the 0,0
// missing-coordinate sentinel, whose plot drags a viewport into the
// Atlantic. Shared by the map's plotting gate and the saved-region parser
// so the two can't disagree about what a usable point is.
export function usableCoords(lat: number, lng: number): boolean {
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return false
  return !(lat === 0 && lng === 0)
}

// The geo filter triple exactly as the filter bar writes it, shared with the
// welcome screen's region step so every surface that seeds a location into
// the URL produces the same params. `city` is the display label travelling
// with the coordinates; omitted (geolocation has no name), the explicit
// undefined clears any stale label on merge.
export function geoFilterPatch(
  lat: number,
  lng: number,
  city?: string,
): { lat: number; lng: number; city: string | undefined } {
  return { lat: coordParam(lat), lng: coordParam(lng), city }
}

type CityAgg = { name: string; latSum: number; lngSum: number; n: number }

// Cities with coordinates, aggregated across events: an event's locality and
// its coordinates often live in separate location entries, so each locality
// falls back to the first coordinates found anywhere on the event.
function collectCities(events: VenueEvent[]): Map<string, CityAgg> {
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

// Same as-you-type semantics as event search (tokensMatchPrefixes), applied
// to one facet value.
function valueMatches(value: string, qTokens: string[]): boolean {
  return tokensMatchPrefixes(tokenize(value), qTokens)
}

// The values an event contributes to a non-city facet. Locations go through
// locationText so the picker offers exactly the fields the location filter
// matches against.
function facetValuesOf(e: VenueEvent, facet: FacetKind): string[] {
  if (facet === 'location') return e.locations.flatMap(locationText)
  if (facet === 'tag') return e.tags
  return (e.artists ?? []).map((a) => a.name)
}

// Bounded top-N facet values from a candidate set of events, for the
// searchable filter pickers. Values are deduped case-insensitively (first
// spelling seen wins), counted per event, and ranked by count so the most
// common matches surface first regardless of how many values exist overall.
export function collectFacetOptions(
  events: VenueEvent[],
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
      // Dedupe case-insensitively per event so each event counts a value
      // at most once, regardless of how many fields repeat it.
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
