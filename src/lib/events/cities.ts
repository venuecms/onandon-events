import type { FacetOption } from './filter'

export type DefaultCity = { value: string; lat: number; lng: number }

// The cities the location picker offers before anything is typed.
//
// This list used to be derived from the store, which meant it showed whichever
// localities the busiest publishers happened to post in — in practice all US
// ones, in a product that is not US-focused — and offered nothing at all from a
// cold or thin store. So it is curated instead (VEN-1061). Typing still
// searches the store, so a city that is not here is never unreachable.
//
// Coordinates are city centres at the precision coordParam keeps, which is
// what the geo filter centres its radius on. They are deliberately fixed
// rather than averaged from the matching events: the same pick has to land on
// the same point every time, including for the cities that have no events yet.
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

// The curated list as picker options, bounded by the caller's limit. `count`
// is 0 throughout: these were never scanned off events, and no surface shows
// the number — the same convention matchingFacetOptions already follows.
export function defaultCityOptions(limit: number): FacetOption[] {
  if (limit <= 0) return []
  return DEFAULT_CITIES.slice(0, limit).map((city) => ({
    value: city.value,
    count: 0,
    lat: city.lat,
    lng: city.lng,
  }))
}
