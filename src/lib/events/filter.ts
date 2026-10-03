import { cleanParam } from '#/lib/search'
import {
  locationText,
  matchesQuery,
  queryTokens,
  tokenize,
  tokensMatchPrefixes,
} from './text'
import type { EventFilters, EventLocation, VenueEvent } from './types'

export const DEFAULT_RADIUS_KM = 50
const EARTH_RADIUS_KM = 6371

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
    lat: cleanParam(data.lat),
    lng: cleanParam(data.lng),
    radius: cleanParam(data.radius),
    city: cleanParam(data.city),
  }
}

function haversineKm(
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

function coordsOf(l: EventLocation): { lat: number; lng: number } | null {
  if (!l.latitude || !l.longitude) return null
  const lat = Number(l.latitude)
  const lng = Number(l.longitude)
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

  const lat = f.lat ? Number(f.lat) : NaN
  const lng = f.lng ? Number(f.lng) : NaN
  const near = Number.isFinite(lat) && Number.isFinite(lng)
  const radiusRaw = f.radius ? Number(f.radius) : NaN
  const radiusKm =
    Number.isFinite(radiusRaw) && radiusRaw > 0 ? radiusRaw : DEFAULT_RADIUS_KM

  return events.filter((e) => {
    if (mode && (e.mode ?? '').toLowerCase() !== mode) return false
    if (tag) {
      const hasTag = e.tags.some((t) => t.toLowerCase() === tag)
      if (!hasTag) return false
    }
    if (artist) {
      const hasArtist = (e.artists ?? []).some(
        (a) => a.name.toLowerCase() === artist,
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
        const c = coordsOf(l)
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

// Coordinates round-trip through the URL as fixed-precision strings so a
// selected city can be recognized again from the search params alone.
export function coordParam(n: number): string {
  return n.toFixed(4)
}

type CityAgg = { name: string; latSum: number; lngSum: number; n: number }

// Cities with coordinates, aggregated across events: an event's locality and
// its coordinates often live in separate location entries, so each locality
// falls back to the first coordinates found anywhere on the event.
function collectCities(events: VenueEvent[]): Map<string, CityAgg> {
  const cityAgg = new Map<string, CityAgg>()
  for (const e of events) {
    const eventCoords = e.locations.map(coordsOf).find(Boolean) ?? null
    const seenLocalities = new Set<string>()
    for (const l of e.locations) {
      const c = coordsOf(l) ?? eventCoords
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

export function collectModes(events: VenueEvent[]): string[] {
  const modes = new Set<string>()
  for (const e of events) {
    if (e.mode) modes.add(e.mode)
  }
  return [...modes].sort()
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
