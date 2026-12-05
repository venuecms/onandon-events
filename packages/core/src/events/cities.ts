import { cityKey, facetValueMatches, usableGridCoords } from './filter.ts'
import type { FacetOption } from './filter.ts'

export type DefaultCity = { value: string; lat: number; lng: number }

// Coordinates are fixed, not averaged over events, so a pick always lands on
// the same point, even for a city with no events yet — and on the grid the
// readers filter by, so picking one asks for the cell a pick already filled.
export const DEFAULT_CITIES: readonly DefaultCity[] = [
  { value: 'Los Angeles', lat: 34.05, lng: -118.24 },
  { value: 'New York', lat: 40.71, lng: -74.01 },
  { value: 'Chicago', lat: 41.88, lng: -87.63 },
  { value: 'Austin', lat: 30.27, lng: -97.74 },
  { value: 'Stockholm', lat: 59.33, lng: 18.07 },
  { value: 'Oslo', lat: 59.91, lng: 10.75 },
  { value: 'Copenhagen', lat: 55.68, lng: 12.57 },
  { value: 'Malmö', lat: 55.61, lng: 13 },
  { value: 'Berlin', lat: 52.52, lng: 13.41 },
  { value: 'London', lat: 51.51, lng: -0.13 },
  { value: 'San Francisco', lat: 37.77, lng: -122.42 },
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
    if (!usableGridCoords(o.lat, o.lng)) return false
    const key = cityKey(o.value)
    if (listed.has(key)) return false
    listed.add(key)
    return true
  })
  return [...curated, ...rest].slice(0, limit)
}
