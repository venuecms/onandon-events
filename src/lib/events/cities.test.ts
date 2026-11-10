import { describe, expect, it } from 'vitest'
import {
  CITY_PICKER_LIMIT,
  DEFAULT_CITIES,
  cityOptionsForQuery,
  defaultCityOptions,
} from './cities'
import { coordParam, geoFilterPatch, usableCoords } from './filter'
import {
  locationSelectionOfRegion,
  parseLocationSelection,
  storedLocationPatch,
} from './location-selection'

describe('DEFAULT_CITIES', () => {
  it('is the curated list, in the order it is offered', () => {
    expect(DEFAULT_CITIES.map((c) => c.value)).toEqual([
      'Los Angeles',
      'New York',
      'Chicago',
      'Austin',
      'Stockholm',
      'Oslo',
      'Copenhagen',
      'Malmö',
      'Berlin',
      'London',
      'San Francisco',
    ])
  })

  it('names each city once', () => {
    const keys = DEFAULT_CITIES.map((c) => c.value.toLowerCase())
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('carries coordinates the geo filter can use', () => {
    for (const city of DEFAULT_CITIES) {
      expect(usableCoords(city.lat, city.lng)).toBe(true)
      // Already at the precision the URL keeps, so picking a default city
      // and reading the params back recognizes the same point.
      expect(coordParam(city.lat)).toBe(city.lat)
      expect(coordParam(city.lng)).toBe(city.lng)
    }
  })

  it('places each city at its real centre', () => {
    // A transposed or mistyped pair is silent — it just searches the wrong
    // place — so the two hemispheres are pinned per city.
    const expected: Record<string, { ns: 'N'; ew: 'E' | 'W' }> = {
      'Los Angeles': { ns: 'N', ew: 'W' },
      'New York': { ns: 'N', ew: 'W' },
      Chicago: { ns: 'N', ew: 'W' },
      Austin: { ns: 'N', ew: 'W' },
      Stockholm: { ns: 'N', ew: 'E' },
      Oslo: { ns: 'N', ew: 'E' },
      Copenhagen: { ns: 'N', ew: 'E' },
      Malmö: { ns: 'N', ew: 'E' },
      Berlin: { ns: 'N', ew: 'E' },
      London: { ns: 'N', ew: 'W' },
      'San Francisco': { ns: 'N', ew: 'W' },
    }
    for (const city of DEFAULT_CITIES) {
      const want = expected[city.value]
      expect(want, `no hemisphere expectation for ${city.value}`).toBeDefined()
      expect(city.lat > 0 ? 'N' : 'S').toBe(want.ns)
      expect(city.lng > 0 ? 'E' : 'W').toBe(want.ew)
    }
  })
})

describe('defaultCityOptions', () => {
  it('offers the whole curated list as pickable options', () => {
    const options = defaultCityOptions(DEFAULT_CITIES.length)
    expect(options).toHaveLength(DEFAULT_CITIES.length)
    expect(options.map((o) => o.value)).toEqual(
      DEFAULT_CITIES.map((c) => c.value),
    )
    // CityFilter.pickCity drops an option with no coordinates on the floor.
    for (const option of options) {
      expect(option.lat).toEqual(expect.any(Number))
      expect(option.lng).toEqual(expect.any(Number))
    }
  })

  it('keeps the leading cities when the limit is shorter than the list', () => {
    expect(defaultCityOptions(3).map((o) => o.value)).toEqual([
      'Los Angeles',
      'New York',
      'Chicago',
    ])
  })

  it('does not pad past the curated list when the limit is longer', () => {
    expect(defaultCityOptions(100)).toHaveLength(DEFAULT_CITIES.length)
  })

  it('returns nothing for a non-positive limit', () => {
    expect(defaultCityOptions(0)).toEqual([])
    expect(defaultCityOptions(-1)).toEqual([])
  })

  it('counts nothing: the list is curated, not scanned from events', () => {
    for (const option of defaultCityOptions(DEFAULT_CITIES.length)) {
      expect(option.count).toBe(0)
    }
  })

  it('hands out copies, so a caller cannot mutate the curated list', () => {
    const [first] = defaultCityOptions(1)
    first.value = 'Mutated'
    expect(DEFAULT_CITIES[0].value).toBe('Los Angeles')
  })
})

describe('cityOptionsForQuery', () => {
  const gothenburg = {
    value: 'Gothenburg',
    count: 7,
    lat: 57.7089,
    lng: 11.9746,
  }
  const bergen = { value: 'Bergen', count: 2, lat: 60.3913, lng: 5.3221 }

  it('keeps a curated city the store has never heard of', () => {
    // The regression this exists for: Copenhagen is offered, the viewer types
    // towards it, and an empty store used to answer "No matches."
    expect(cityOptionsForQuery([], 'cop', 20).map((o) => o.value)).toEqual([
      'Copenhagen',
    ])
  })

  it('matches without the diacritic, as the tokenizer folds it', () => {
    expect(cityOptionsForQuery([], 'malmo', 20).map((o) => o.value)).toEqual([
      'Malmö',
    ])
  })

  it('matches on a later word of a two-word city', () => {
    expect(cityOptionsForQuery([], 'angeles', 20).map((o) => o.value)).toEqual([
      'Los Angeles',
    ])
  })

  // Since VEN-1085 a pick writes the store and nothing else, so a row that
  // cannot be stored is a row that does nothing when pressed. collectCities
  // averages a locality's event coordinates, which lands on the 0,0 sentinel
  // when none of them carry any — and locationCoords range-checks nothing, so
  // one bad record can put the average off the globe.
  it('drops a store city it cannot place', () => {
    const nowhere = { value: 'Gothenburg', count: 3, lat: 0, lng: 0 }
    const offWorld = { value: 'Gothenburg', count: 3, lat: 999, lng: 11.97 }
    const unplaced = { value: 'Gothenburg', count: 3 }
    for (const option of [nowhere, offWorld, unplaced]) {
      expect(
        cityOptionsForQuery([option], 'goth', 20).map((o) => o.value),
      ).toEqual([])
    }
    // The real one is still offered.
    expect(
      cityOptionsForQuery([gothenburg], 'goth', 20).map((o) => o.value),
    ).toEqual(['Gothenburg'])
  })

  it('offers the store’s own cities under the curated matches', () => {
    // 'g' prefixes no curated city — and, of the store's two, only
    // Gothenburg's own token.
    expect(
      cityOptionsForQuery([gothenburg, bergen], 'g', 20).map((o) => o.value),
    ).toEqual(['Gothenburg'])
    // A curated match leads a store one that matches just as well.
    expect(
      cityOptionsForQuery([bergen], 'ber', 20).map((o) => o.value),
    ).toEqual(['Berlin', 'Bergen'])
  })

  it('names a city the store also knows exactly once, on the curated point', () => {
    const drifted = { value: 'berlin', count: 40, lat: 52.4, lng: 13.6 }
    const options = cityOptionsForQuery([drifted], 'berlin', 20)
    expect(options).toHaveLength(1)
    // The curated spelling and centre win, so narrowing towards a default
    // city lands on the same point the opening list would have applied.
    expect(options[0]).toEqual({
      value: 'Berlin',
      count: 0,
      lat: 52.52,
      lng: 13.405,
    })
  })

  it('does not list a city twice over a diacritic', () => {
    // The store carries localities verbatim, so the ASCII spelling of a
    // curated city is the common case, not a corner one. Matched on folded
    // tokens, it has to dedupe on them too — otherwise "malmo" offered
    // "Malmö" and "Malmo" as two cities on two different centres.
    const stored = { value: 'Malmo', count: 9, lat: 55.58, lng: 13.05 }
    const options = cityOptionsForQuery([stored], 'malmo', 20)
    expect(options).toHaveLength(1)
    expect(options[0]).toEqual({
      value: 'Malmö',
      count: 0,
      lat: 55.605,
      lng: 13.0038,
    })
  })

  it('returns the whole curated list for an empty query, like the opening list', () => {
    expect(cityOptionsForQuery([], '', 20)).toEqual(defaultCityOptions(20))
  })

  it('honours the limit across both halves', () => {
    const options = cityOptionsForQuery([gothenburg, bergen], '', 12)
    expect(options).toHaveLength(12)
    expect(options.slice(0, 11)).toEqual(defaultCityOptions(11))
    expect(options[11].value).toBe('Gothenburg')
  })

  it('returns nothing for a non-positive limit', () => {
    expect(cityOptionsForQuery([gothenburg], 'g', 0)).toEqual([])
  })

  it('still answers from the curated list with no store half at all', () => {
    // The picker's offline/failed-request path: it merges client-side, so a
    // dead facet request costs the store's cities, not the whole list.
    expect(
      cityOptionsForQuery([], 'sto', CITY_PICKER_LIMIT).map((o) => o.value),
    ).toEqual(['Stockholm'])
    expect(cityOptionsForQuery([], '', CITY_PICKER_LIMIT)).toHaveLength(
      DEFAULT_CITIES.length,
    )
  })

  it('has room for the endpoint’s whole answer beside the curated list', () => {
    expect(CITY_PICKER_LIMIT).toBeGreaterThanOrEqual(DEFAULT_CITIES.length)
  })

  it('names a store city once however the store spells it', () => {
    // collectCities groups localities by toLowerCase, so two spellings of one
    // city are two of its options — on two different centres, neither of them
    // curated.
    const options = cityOptionsForQuery(
      [
        { value: 'Göteborg', count: 5, lat: 57.7089, lng: 11.9746 },
        { value: 'Goteborg', count: 2, lat: 57.72, lng: 11.98 },
      ],
      'goteborg',
      CITY_PICKER_LIMIT,
    )
    expect(options.map((o) => o.value)).toEqual(['Göteborg'])
  })

  it('drops a store city the query has moved past', () => {
    // The picker holds the previous keystroke's options while the next
    // request is in flight (keepPreviousData), so the store's half has to be
    // matched against the query being merged under, not trusted as matching
    // it: "ber" fetched Bergen, and under "berl" it is no longer an answer.
    expect(
      cityOptionsForQuery([bergen], 'ber', CITY_PICKER_LIMIT).map(
        (o) => o.value,
      ),
    ).toEqual(['Berlin', 'Bergen'])
    expect(
      cityOptionsForQuery([bergen], 'berl', CITY_PICKER_LIMIT).map(
        (o) => o.value,
      ),
    ).toEqual(['Berlin'])
  })

  it('leaves the store’s options untouched', () => {
    const store = [gothenburg]
    cityOptionsForQuery(store, 'ber', 20)
    expect(store).toEqual([gothenburg])
  })
})

// What CityFilter.pickCity does with an option, end to end: the geo params go
// into the URL and the same pick is persisted for the next visit. The parse
// gate drops a selection whose coordinates or label don't round-trip, and it
// drops it *silently* — so a sloppy curated entry would filter the feed once
// and then be forgotten. Every default city has to clear that gate.
describe('picking a default city', () => {
  for (const city of DEFAULT_CITIES) {
    it(`keeps ${city.value} through the URL and the stored selection`, () => {
      const patch = geoFilterPatch(city.lat, city.lng, city.value)
      expect(patch).toEqual({
        lat: city.lat,
        lng: city.lng,
        city: city.value,
      })

      const stored = parseLocationSelection(
        locationSelectionOfRegion({
          lat: patch.lat,
          lng: patch.lng,
          city: patch.city,
        }),
      )
      expect(stored).toEqual({
        kind: 'city',
        lat: city.lat,
        lng: city.lng,
        city: city.value,
      })

      // And restores to the params it was picked with, so the control shows
      // the same city it showed when it was chosen.
      expect(storedLocationPatch(stored)).toEqual({
        ...patch,
        radius: undefined,
      })
    })
  }
})
