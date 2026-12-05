import { describe, expect, it } from 'vitest'
import { geoFilterPatch } from './filter'
import {
  LOCATION_COOKIE,
  clearLocationSelection,
  locationSelectionOfRegion,
  parseLocationSelection,
  parseStoredLocation,
  readCookieValue,
  readLocationSelection,
  saveLocationRadius,
  saveLocationSelection,
  storedLocationPatch,
  subscribeToLocationSelection,
  withStoredLocation,
} from './location-selection'
import type { CookieJar } from './location-selection'

function memoryJar(): CookieJar & { map: Map<string, string> } {
  const map = new Map<string, string>()
  return {
    map,
    get: (name) => map.get(name) ?? null,
    set: (name, value, _maxAge) => {
      if (value === null) map.delete(name)
      else map.set(name, value)
    },
  }
}

describe('location selection (VEN-1047)', () => {
  it('round-trips a picked city', () => {
    const jar = memoryJar()
    saveLocationSelection(
      { kind: 'city', lat: 59.3293, lng: 18.0686, city: 'Stockholm' },
      jar,
    )
    expect(readLocationSelection(jar)).toEqual({
      kind: 'city',
      lat: 59.33,
      lng: 18.07,
      city: 'Stockholm',
    })
  })

  it('stores a pick on the grid the readers filter by', () => {
    const jar = memoryJar()
    saveLocationSelection(
      { kind: 'near-me', lat: 59.3329123, lng: 18.0686987 },
      jar,
    )
    expect(readLocationSelection(jar)).toEqual({
      kind: 'near-me',
      lat: 59.33,
      lng: 18.07,
    })
  })

  it('round-trips a near-me grant with its coordinates', () => {
    const jar = memoryJar()
    saveLocationSelection({ kind: 'near-me', lat: 55.6, lng: 13.0 }, jar)
    expect(readLocationSelection(jar)).toEqual({
      kind: 'near-me',
      lat: 55.6,
      lng: 13,
    })
  })

  it('round-trips an explicit Anywhere, which is a selection of its own', () => {
    const jar = memoryJar()
    saveLocationSelection({ kind: 'anywhere' }, jar)
    expect(readLocationSelection(jar)).toEqual({ kind: 'anywhere' })
  })

  it('normalizes coordinates to the URL precision, like SavedRegion', () => {
    const jar = memoryJar()
    saveLocationSelection(
      { kind: 'near-me', lat: 55.600001234, lng: 13.000009876 },
      jar,
    )
    expect(readLocationSelection(jar)).toEqual({
      kind: 'near-me',
      lat: 55.6,
      lng: 13,
    })
  })

  it('reads nothing from an empty jar', () => {
    expect(readLocationSelection(memoryJar())).toBeNull()
  })

  it('clears back to "never chose"', () => {
    const jar = memoryJar()
    saveLocationSelection({ kind: 'anywhere' }, jar)
    clearLocationSelection(jar)
    expect(readLocationSelection(jar)).toBeNull()
  })

  it('an unparseable pick leaves the last good selection in place', () => {
    const jar = memoryJar()
    saveLocationSelection(
      { kind: 'city', lat: 59.3293, lng: 18.0686, city: 'Stockholm' },
      jar,
    )
    saveLocationSelection(
      { kind: 'city', lat: 0, lng: 0, city: 'Null I.' },
      jar,
    )
    saveLocationSelection(
      { kind: 'city', lat: 52.52, lng: 13.405, city: ' ' },
      jar,
    )
    expect(readLocationSelection(jar)).toEqual({
      kind: 'city',
      lat: 59.33,
      lng: 18.07,
      city: 'Stockholm',
    })
  })

  it.each([
    ['not json', 'oops'],
    ['wrong shape', JSON.stringify({ kind: 'city' })],
    ['unusable coords', JSON.stringify({ kind: 'near-me', lat: 0, lng: 0 })],
    [
      'city without a name',
      JSON.stringify({ kind: 'city', lat: 59.3, lng: 18.1 }),
    ],
    ['unknown kind', JSON.stringify({ kind: 'galaxy', lat: 1, lng: 2 })],
    ['non-object', JSON.stringify(7)],
  ])('reads %s as no selection', (_name, raw) => {
    expect(parseStoredLocation(raw)).toBeNull()
  })

  it('parses a near-me payload but drops a stray city label on it', () => {
    expect(
      parseLocationSelection({
        kind: 'near-me',
        lat: 55.6,
        lng: 13.0,
        city: 'Malmö',
      }),
    ).toEqual({ kind: 'near-me', lat: 55.6, lng: 13 })
  })

  describe('the radius riding with a selection', () => {
    it('round-trips with a city pick', () => {
      const jar = memoryJar()
      saveLocationSelection(
        {
          kind: 'city',
          lat: 59.3293,
          lng: 18.0686,
          city: 'Stockholm',
          radiusKm: 100,
        },
        jar,
      )
      expect(readLocationSelection(jar)).toEqual({
        kind: 'city',
        lat: 59.33,
        lng: 18.07,
        city: 'Stockholm',
        radiusKm: 100,
      })
    })

    it('round-trips with a near-me grant', () => {
      const jar = memoryJar()
      saveLocationSelection(
        { kind: 'near-me', lat: 55.6, lng: 13, radiusKm: 25 },
        jar,
      )
      expect(readLocationSelection(jar)).toEqual({
        kind: 'near-me',
        lat: 55.6,
        lng: 13,
        radiusKm: 25,
      })
    })

    it('survives a new pick that names none, and an explicit one wins', () => {
      const jar = memoryJar()
      saveLocationSelection(
        {
          kind: 'city',
          lat: 59.3293,
          lng: 18.0686,
          city: 'Stockholm',
          radiusKm: 100,
        },
        jar,
      )
      saveLocationSelection({ kind: 'near-me', lat: 55.6, lng: 13 }, jar)
      expect(readLocationSelection(jar)).toEqual({
        kind: 'near-me',
        lat: 55.6,
        lng: 13,
        radiusKm: 100,
      })
      saveLocationSelection(
        { kind: 'near-me', lat: 55.6, lng: 13, radiusKm: 25 },
        jar,
      )
      expect(readLocationSelection(jar)).toEqual({
        kind: 'near-me',
        lat: 55.6,
        lng: 13,
        radiusKm: 25,
      })
    })

    it('does not outlive a cleared location', () => {
      const jar = memoryJar()
      saveLocationSelection(
        { kind: 'near-me', lat: 55.6, lng: 13, radiusKm: 100 },
        jar,
      )
      saveLocationSelection({ kind: 'anywhere' }, jar)
      saveLocationSelection(
        { kind: 'city', lat: 52.52, lng: 13.405, city: 'Berlin' },
        jar,
      )
      expect(readLocationSelection(jar)).toEqual({
        kind: 'city',
        lat: 52.52,
        lng: 13.41,
        city: 'Berlin',
      })
    })

    it.each([
      ['zero', 0],
      ['negative', -10],
      ['not finite', Number.POSITIVE_INFINITY],
      ['not a number', '100'],
    ])('drops a %s radius but keeps the selection', (_name, radiusKm) => {
      expect(
        parseLocationSelection({
          kind: 'near-me',
          lat: 55.6,
          lng: 13,
          radiusKm,
        }),
      ).toEqual({ kind: 'near-me', lat: 55.6, lng: 13 })
    })
  })
})

describe('saveLocationRadius', () => {
  it('writes the radius into the stored selection', () => {
    const jar = memoryJar()
    saveLocationSelection(
      { kind: 'city', lat: 59.3293, lng: 18.0686, city: 'Stockholm' },
      jar,
    )
    saveLocationRadius(250, { lat: 59.3293, lng: 18.0686 }, jar)
    expect(readLocationSelection(jar)).toEqual({
      kind: 'city',
      lat: 59.33,
      lng: 18.07,
      city: 'Stockholm',
      radiusKm: 250,
    })
  })

  it('leaves Anywhere and "never chose" alone', () => {
    const anywhere = memoryJar()
    saveLocationSelection({ kind: 'anywhere' }, anywhere)
    saveLocationRadius(100, { lat: 55.6, lng: 13 }, anywhere)
    expect(readLocationSelection(anywhere)).toEqual({ kind: 'anywhere' })

    const empty = memoryJar()
    saveLocationRadius(100, { lat: 55.6, lng: 13 }, empty)
    expect(readLocationSelection(empty)).toBeNull()
  })

  it('refuses a radius sized for a location that is not the stored one', () => {
    const jar = memoryJar()
    saveLocationSelection(
      {
        kind: 'city',
        lat: 59.3293,
        lng: 18.0686,
        city: 'Stockholm',
        radiusKm: 100,
      },
      jar,
    )
    saveLocationRadius(250, { lat: 52.52, lng: 13.405 }, jar)
    expect(readLocationSelection(jar)).toEqual({
      kind: 'city',
      lat: 59.33,
      lng: 18.07,
      city: 'Stockholm',
      radiusKm: 100,
    })
  })
})

describe('readCookieValue', () => {
  it('finds the named cookie among others, decoded', () => {
    const header = `a=1; ${LOCATION_COOKIE}=${encodeURIComponent('{"kind":"anywhere"}')}; b=2`
    expect(readCookieValue(header, LOCATION_COOKIE)).toBe('{"kind":"anywhere"}')
  })

  it('answers null for an absent cookie or a broken encoding', () => {
    expect(readCookieValue('a=1; b=2', LOCATION_COOKIE)).toBeNull()
    expect(
      readCookieValue(`${LOCATION_COOKIE}=%E0%A4%A`, LOCATION_COOKIE),
    ).toBeNull()
  })
})

describe('storedLocationPatch', () => {
  it('is geoFilterPatch for a stored city — one shape, one source', () => {
    expect(
      storedLocationPatch({
        kind: 'city',
        lat: 59.3293,
        lng: 18.0686,
        city: 'Stockholm',
      }),
    ).toEqual(geoFilterPatch(59.3293, 18.0686, 'Stockholm'))
  })

  it('is geoFilterPatch without a label for stored near-me coordinates', () => {
    expect(
      storedLocationPatch({ kind: 'near-me', lat: 55.6, lng: 13 }),
    ).toEqual(geoFilterPatch(55.6, 13))
  })

  it('applies nothing for Anywhere or an absent selection', () => {
    expect(storedLocationPatch({ kind: 'anywhere' })).toBeNull()
    expect(storedLocationPatch(null)).toBeNull()
  })

  it('carries a stored radius back onto the URL with the coordinates', () => {
    expect(
      storedLocationPatch({
        kind: 'city',
        lat: 59.3293,
        lng: 18.0686,
        city: 'Stockholm',
        radiusKm: 100,
      }),
    ).toEqual({ ...geoFilterPatch(59.3293, 18.0686, 'Stockholm'), radius: 100 })
  })

  it('explicitly clears the radius when none is stored', () => {
    const patch = storedLocationPatch({ kind: 'near-me', lat: 55.6, lng: 13 })
    expect(patch).not.toBeNull()
    expect('radius' in patch!).toBe(true)
    expect(patch!.radius).toBeUndefined()
  })
})

describe('locationSelectionOfRegion', () => {
  it('reads a named region as a city pick and a nameless one as near-me', () => {
    expect(
      locationSelectionOfRegion({
        lat: 59.3293,
        lng: 18.0686,
        city: 'Stockholm',
      }),
    ).toEqual({ kind: 'city', lat: 59.3293, lng: 18.0686, city: 'Stockholm' })
    expect(locationSelectionOfRegion({ lat: 55.6, lng: 13 })).toEqual({
      kind: 'near-me',
      lat: 55.6,
      lng: 13,
    })
  })
})

describe('the location in force', () => {
  const STOCKHOLM = {
    kind: 'city',
    lat: 59.3293,
    lng: 18.0686,
    city: 'Stockholm',
  } as const

  it('folds the stored selection into a search that carries no location', () => {
    expect(withStoredLocation({ q: 'drone' }, STOCKHOLM)).toEqual({
      q: 'drone',
      ...geoFilterPatch(59.3293, 18.0686, 'Stockholm'),
      radius: undefined,
    })
  })

  it('overrules a location that reached the search some other way', () => {
    expect(
      withStoredLocation({ lat: 55.6, lng: 13, city: 'Malmö' }, STOCKHOLM),
    ).toEqual({
      ...geoFilterPatch(59.3293, 18.0686, 'Stockholm'),
      radius: undefined,
    })
  })

  it('applies neither an explicit Anywhere nor an absent selection', () => {
    expect(withStoredLocation({ q: 'drone' }, { kind: 'anywhere' })).toEqual({
      q: 'drone',
    })
    expect(withStoredLocation({ q: 'drone' }, null)).toEqual({
      q: 'drone',
    })
  })

  it('carries the stored radius with the location it sizes', () => {
    expect(withStoredLocation({}, { ...STOCKHOLM, radiusKm: 100 }).radius).toBe(
      100,
    )
  })
})

describe('subscribing to the selection', () => {
  it('announces every write and every clear', () => {
    const jar = memoryJar()
    let changes = 0
    const stop = subscribeToLocationSelection(() => {
      changes += 1
    })

    saveLocationSelection({ kind: 'anywhere' }, jar)
    expect(changes).toBe(1)
    saveLocationSelection(
      { kind: 'city', lat: 59.3293, lng: 18.0686, city: 'Stockholm' },
      jar,
    )
    expect(changes).toBe(2)
    saveLocationRadius(100, { lat: 59.3293, lng: 18.0686 }, jar)
    expect(changes).toBe(3)
    clearLocationSelection(jar)
    expect(changes).toBe(4)

    stop()
    saveLocationSelection({ kind: 'anywhere' }, jar)
    expect(changes).toBe(4)
  })

  it('says nothing when the write was refused', () => {
    const jar = memoryJar()
    let changes = 0
    const stop = subscribeToLocationSelection(() => {
      changes += 1
    })
    saveLocationSelection({ kind: 'near-me', lat: 0, lng: 0 }, jar)
    expect(readLocationSelection(jar)).toBeNull()
    expect(changes).toBe(0)
    stop()
  })

  it('tells every subscriber once', () => {
    const jar = memoryJar()
    const heard: string[] = []
    const stopA = subscribeToLocationSelection(() => {
      heard.push('a')
      stopA()
    })
    const stopB = subscribeToLocationSelection(() => heard.push('b'))
    saveLocationSelection({ kind: 'anywhere' }, jar)
    expect(heard).toEqual(['a', 'b'])
    saveLocationSelection({ kind: 'anywhere' }, jar)
    expect(heard).toEqual(['a', 'b', 'b'])
    stopB()
  })
})
