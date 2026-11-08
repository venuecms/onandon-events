import { matchingFacetOptions } from './filter'
import type { FacetOption } from './filter'

export type DefaultCity = { value: string; lat: number; lng: number }

// The cities the location picker offers, before anything is typed and
// alongside whatever the store matches once something is.
//
// This list used to be nothing but the store's own localities, which meant the
// picker opened on whichever cities the busiest publishers happened to post in
// — in practice all US ones, in a product that is not US-focused — and opened
// on nothing at all from a cold or thin store. So it is curated (VEN-1061).
// Nothing here narrows what is reachable: the store's cities still come back
// for a typed query, so a city that is not on this list is only un-defaulted,
// never unavailable.
//
// Coordinates are city centres at the precision coordParam keeps, which is
// what the geo filter centres its radius on. They are deliberately fixed
// rather than averaged over the matching events: the same pick has to land on
// the same point every time, including for the cities that have no events yet.
export const DEFAULT_CITIES: readonly DefaultCity[] = [
  { value: 'Los Angeles', lat: 34.0522, lng: -118.2437 },
  { value: 'New York', lat: 40.7128, lng: -74.006 },
  { value: 'Chicago', lat: 41.8781, lng: -87.6298 },
  { value: 'Austin', lat: 30.2672, lng: -97.7431 },
  { value: 'Stockholm', lat: 59.3293, lng: 18.0686 },
  { value: 'Oslo', lat: 59.9139, lng: 10.7522 },
  { value: 'Copenhagen', lat: 55.6761, lng: 12.5683 },
  // The diacritic is the city's own spelling, and costs nothing to type
  // around: tokenize folds it, so "malmo" matches (it is that function's
  // worked example).
  { value: 'Malmö', lat: 55.605, lng: 13.0038 },
  { value: 'Berlin', lat: 52.52, lng: 13.405 },
  { value: 'London', lat: 51.5072, lng: -0.1276 },
  { value: 'San Francisco', lat: 37.7749, lng: -122.4194 },
]

// `count` is 0 throughout: these were never scanned off events, and no
// surface shows the number — the same convention matchingFacetOptions and
// withSelectedOptions already follow for an option that wasn't counted.
function cityOption(city: DefaultCity): FacetOption {
  return { value: city.value, count: 0, lat: city.lat, lng: city.lng }
}

// The opening list: the curated cities, bounded by the caller's limit. Takes
// no events, so it answers from a cold store and without a scan.
export function defaultCityOptions(limit: number): FacetOption[] {
  if (limit <= 0) return []
  return DEFAULT_CITIES.slice(0, limit).map(cityOption)
}

// The city picker's options for a typed query: the curated cities the query
// matches, then whatever the store adds under it.
//
// The curated cities have to survive typing, or the opening list would be a
// trap — a viewer who sees Copenhagen and types "cop" to narrow to it would
// get "No matches" for as long as no Copenhagen event is indexed, since the
// picker asks the server per keystroke and does no filtering of its own
// (`shouldFilter={false}`). They lead, and win the spelling and coordinates
// of a city the store also knows, so narrowing towards a default city keeps
// landing on the entry it was offered as.
export function cityOptionsForQuery(
  storeOptions: FacetOption[],
  q: string,
  limit: number,
): FacetOption[] {
  if (limit <= 0) return []
  const byValue = new Map(DEFAULT_CITIES.map((city) => [city.value, city]))
  // Through matchingFacetOptions rather than its own comparison, so a default
  // city matches exactly what a typed query matches anywhere else.
  const curated = matchingFacetOptions([...byValue.keys()], q).flatMap((o) => {
    const city = byValue.get(o.value)
    return city ? [cityOption(city)] : []
  })
  const listed = new Set(curated.map((o) => o.value.toLowerCase()))
  const rest = storeOptions.filter((o) => !listed.has(o.value.toLowerCase()))
  return [...curated, ...rest].slice(0, limit)
}
