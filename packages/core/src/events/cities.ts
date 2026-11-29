import { cityKey, facetValueMatches, usableCoords } from './filter.ts'
import type { FacetOption } from './filter.ts'

export type DefaultCity = { value: string; lat: number; lng: number }

// Coordinates are fixed, not averaged over events, so a pick always lands on
// the same point, even for a city with no events yet.
export const DEFAULT_CITIES: readonly DefaultCity[] = [
  { value: 'Los Angeles', lat: 34.0522, lng: -118.2437 },
  { value: 'New York', lat: 40.7128, lng: -74.006 },
  { value: 'Chicago', lat: 41.8781, lng: -87.6298 },
  { value: 'Austin', lat: 30.2672, lng: -97.7431 },
  { value: 'Stockholm', lat: 59.3293, lng: 18.0686 },
  { value: 'Oslo', lat: 59.9139, lng: 10.7522 },
  { value: 'Copenhagen', lat: 55.6761, lng: 12.5683 },
  { value: 'Malmö', lat: 55.605, lng: 13.0038 },
  { value: 'Berlin', lat: 52.52, lng: 13.405 },
  { value: 'London', lat: 51.5072, lng: -0.1276 },
  { value: 'San Francisco', lat: 37.7749, lng: -122.4194 },
]

export const CITY_PICKER_LIMIT = 20

function cityOption(city: DefaultCity): FacetOption {
  return { value: city.value, count: 0, lat: city.lat, lng: city.lng }
}

export function defaultCityOptions(limit: number): FacetOption[] {
  if (limit <= 0) return []
  return DEFAULT_CITIES.slice(0, limit).map(cityOption)
}

// Curated cities lead and a curated name is listed once, on its curated centre,
// even when the store carries that name: store localities are keyed by name
// alone, so same-named cities could not be told apart anyway.
export function cityOptionsForQuery(
  storeOptions: FacetOption[],
  q: string,
  limit: number,
): FacetOption[] {
  if (limit <= 0) return []
  const curated = DEFAULT_CITIES.filter((city) =>
    facetValueMatches(city.value, q),
  ).map(cityOption)
  const listed = new Set(curated.map((o) => cityKey(o.value)))
  // Rematched, not trusted: the options can still be the previous keystroke's
  // (keepPreviousData). Then deduped on the folded key, against both halves.
  const rest = storeOptions.filter((o) => {
    if (!facetValueMatches(o.value, q)) return false
    // collectCities averages coordinates, so a locality can land on 0,0 or off
    // the globe; the store's parse gate refuses both.
    if (o.lat === undefined || o.lng === undefined) return false
    if (!usableCoords(o.lat, o.lng)) return false
    const key = cityKey(o.value)
    if (listed.has(key)) return false
    listed.add(key)
    return true
  })
  return [...curated, ...rest].slice(0, limit)
}
