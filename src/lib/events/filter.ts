import { cleanParam } from '#/lib/search'
import { locationText, matchesQuery } from './text'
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

export type CityFacet = { name: string; lat: number; lng: number }

export function collectFacets(events: VenueEvent[]) {
  const locations = new Set<string>()
  const modes = new Set<string>()
  const tags = new Set<string>()
  const artists = new Set<string>()
  const cityAgg = new Map<
    string,
    { name: string; latSum: number; lngSum: number; n: number }
  >()
  for (const e of events) {
    // An event's locality and its coordinates often live in separate location
    // entries, so fall back to the first coordinates found anywhere on the
    // event when a locality entry has none of its own.
    const eventCoords = e.locations.map(coordsOf).find(Boolean) ?? null
    const seenLocalities = new Set<string>()
    for (const l of e.locations) {
      if (l.name) locations.add(l.name)
      if (l.locality) locations.add(l.locality)
      if (l.country) locations.add(l.country)
      const c = coordsOf(l) ?? eventCoords
      if (l.locality && c) {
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
    if (e.mode) modes.add(e.mode)
    for (const t of e.tags) tags.add(t)
    for (const a of e.artists ?? []) artists.add(a.name)
  }
  const cities: CityFacet[] = [...cityAgg.values()]
    .map((a) => ({ name: a.name, lat: a.latSum / a.n, lng: a.lngSum / a.n }))
    .sort((a, b) => a.name.localeCompare(b.name))
  return {
    locations: [...locations].sort((a, b) => a.localeCompare(b)),
    modes: [...modes].sort(),
    tags: [...tags].sort((a, b) => a.localeCompare(b)),
    artists: [...artists].sort((a, b) => a.localeCompare(b)),
    cities,
  }
}
