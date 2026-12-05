import { describe, expect, it } from 'vitest'
import {
  CITY_PICKER_LIMIT,
  DEFAULT_CITIES,
  cityOptionsForQuery,
  defaultCityOptions,
} from './cities.ts'
import { gridCoord, usableCoords } from './filter.ts'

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

  it('carries coordinates the geo filter can use, on its grid', () => {
    for (const city of DEFAULT_CITIES) {
      expect(usableCoords(city.lat, city.lng)).toBe(true)
      expect(gridCoord(city.lat)).toBe(city.lat)
      expect(gridCoord(city.lng)).toBe(city.lng)
    }
  })

  it('places each city at its real centre', () => {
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

  it('drops a store city it cannot place', () => {
    const nowhere = { value: 'Gothenburg', count: 3, lat: 0, lng: 0 }
    const offWorld = { value: 'Gothenburg', count: 3, lat: 999, lng: 11.97 }
    const unplaced = { value: 'Gothenburg', count: 3 }
    for (const option of [nowhere, offWorld, unplaced]) {
      expect(
        cityOptionsForQuery([option], 'goth', 20).map((o) => o.value),
      ).toEqual([])
    }
    expect(
      cityOptionsForQuery([gothenburg], 'goth', 20).map((o) => o.value),
    ).toEqual(['Gothenburg'])
  })

  it('offers the store’s own cities under the curated matches', () => {
    expect(
      cityOptionsForQuery([gothenburg, bergen], 'g', 20).map((o) => o.value),
    ).toEqual(['Gothenburg'])
    expect(
      cityOptionsForQuery([bergen], 'ber', 20).map((o) => o.value),
    ).toEqual(['Berlin', 'Bergen'])
  })

  it('names a city the store also knows exactly once, on the curated point', () => {
    const drifted = { value: 'berlin', count: 40, lat: 52.4, lng: 13.6 }
    const options = cityOptionsForQuery([drifted], 'berlin', 20)
    expect(options).toHaveLength(1)
    expect(options[0]).toEqual({
      value: 'Berlin',
      count: 0,
      lat: 52.52,
      lng: 13.41,
    })
  })

  it('does not list a city twice over a diacritic', () => {
    const stored = { value: 'Malmo', count: 9, lat: 55.58, lng: 13.05 }
    const options = cityOptionsForQuery([stored], 'malmo', 20)
    expect(options).toHaveLength(1)
    expect(options[0]).toEqual({
      value: 'Malmö',
      count: 0,
      lat: 55.61,
      lng: 13,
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
