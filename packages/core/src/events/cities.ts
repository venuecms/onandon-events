import { cityKey, facetValueMatches, usableCoords } from './filter.ts'
import type { FacetOption } from './filter.ts'

export type DefaultCity = { value: string; lat: number; lng: number }

// The cities the location picker offers, before anything is typed and
// alongside whatever the store matches once something is.
//
// This list used to be nothing but the store's own localities, which meant the
// picker opened on whichever cities the busiest publishers happened to post in
// — in practice all US ones, in a product that is not US-focused — and opened
// on nothing at all from a cold or thin store. So it is curated (VEN-1061).
// The store's cities still come back for a typed query, so a city that is not
// on this list is only un-defaulted, not unavailable — with the one exception
// cityOptionsForQuery documents, a store city that shares a curated name.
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

// How many options the city picker lists, curated and store-derived
// together. Sent to the facet endpoint as well as applied to the merge, so
// the two halves are bounded by one number rather than by this and whatever
// the endpoint defaults to.
export const CITY_PICKER_LIMIT = 20

// `count` is 0 throughout: these were never scanned off events, and no
// surface shows the number — the standing convention for an option that
// wasn't counted.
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
// matches, then whatever the store adds under them.
//
// The curated cities have to survive typing, or the opening list would be a
// trap — a viewer who sees Copenhagen and types "cop" to narrow to it would
// get "No matches" for as long as no Copenhagen event is indexed, since the
// picker asks the server per keystroke and does no filtering of its own
// (`shouldFilter={false}`). So they lead, and a curated name is listed once,
// on its curated centre, even when the store carries that name too.
//
// That last part is a deliberate call, not an oversight: a curated name
// resolves to the city this list means by it. "Austin" is Austin TX, and a
// store that only knows an Austin elsewhere no longer reaches it from here.
// The store cannot express the difference anyway — collectCities keys
// localities by name and averages their coordinates, so same-named cities
// were already one option on a meaningless midpoint — and two options reading
// "London" would be indistinguishable in the list (and collide on CityFilter's
// `key={option.value}`). Disambiguating them needs a region in the label,
// which the city facet does not carry.
export function cityOptionsForQuery(
  storeOptions: FacetOption[],
  q: string,
  limit: number,
): FacetOption[] {
  if (limit <= 0) return []
  // Through facetValueMatches rather than its own comparison, so a default
  // city matches exactly what a typed query matches anywhere else.
  const curated = DEFAULT_CITIES.filter((city) =>
    facetValueMatches(city.value, q),
  ).map(cityOption)
  const listed = new Set(curated.map((o) => cityKey(o.value)))
  // The store's half is matched again here rather than taken on trust: the
  // picker merges against what is in the box now, while the options in hand
  // can still be the previous keystroke's (keepPreviousData), which left the
  // list half-narrowed — "Bergen" still offered under "berl". The predicate
  // is the one the store already applied, so an up-to-date answer loses
  // nothing to it.
  //
  // Then deduped against the curated half *and against itself*, on the one
  // folded key: collectCities groups localities by `toLowerCase()`, so a
  // store carrying both "Göteborg" and "Goteborg" offers them as two cities
  // on two centres. First spelling seen wins, as it does there.
  const rest = storeOptions.filter((o) => {
    if (!facetValueMatches(o.value, q)) return false
    // A city the store cannot place is not an option. collectCities averages
    // the coordinates of a locality's events, so a locality whose events
    // carry none lands on the 0,0 sentinel — and locationCoords range-checks
    // nothing, so one bad record can put the average off the globe. The
    // store's parse gate refuses both, and since VEN-1085 a pick writes
    // nothing *but* the store, so listing one would be a row that does
    // nothing when pressed.
    if (o.lat === undefined || o.lng === undefined) return false
    if (!usableCoords(o.lat, o.lng)) return false
    const key = cityKey(o.value)
    if (listed.has(key)) return false
    listed.add(key)
    return true
  })
  return [...curated, ...rest].slice(0, limit)
}
