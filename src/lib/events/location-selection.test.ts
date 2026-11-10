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
      lat: 59.3293,
      lng: 18.0686,
      city: 'Stockholm',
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

  // A pick that cannot round-trip (a 0,0 facet aggregate, a label cleanParam
  // empties) is dropped — and deliberately does NOT destroy the stored one.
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
      lat: 59.3293,
      lng: 18.0686,
      city: 'Stockholm',
    })
  })

  // The stored payload is untrusted: a hand-edited cookie, a stale schema, or
  // another tab's garbage must read as "no selection", never throw.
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

  // The radius persists with the location (VEN-1047 follow-up): a viewer who
  // widened Stockholm to 100 km gets Stockholm at 100 km back, not Stockholm
  // at the default.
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
        lat: 59.3293,
        lng: 18.0686,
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

    // A pick that doesn't name a radius keeps the stored one: the carry is
    // the store's own property, so the map's prompt and the welcome flow
    // can't wipe a widened circle just because they never heard of it. A
    // cleared location drops it, so the next pick starts at the default.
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
        lng: 13.405,
        city: 'Berlin',
      })
    })

    // The payload is untrusted; a radius that cannot size a circle must not
    // take the whole selection down with it — the location is still good.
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
      lat: 59.3293,
      lng: 18.0686,
      city: 'Stockholm',
      radiusKm: 250,
    })
  })

  // A radius modifies a location; with none stored there is nothing for it to
  // persist against — an Anywhere or absent selection stays exactly as it was.
  it('leaves Anywhere and "never chose" alone', () => {
    const anywhere = memoryJar()
    saveLocationSelection({ kind: 'anywhere' }, anywhere)
    saveLocationRadius(100, { lat: 55.6, lng: 13 }, anywhere)
    expect(readLocationSelection(anywhere)).toEqual({ kind: 'anywhere' })

    const empty = memoryJar()
    saveLocationRadius(100, { lat: 55.6, lng: 13 }, empty)
    expect(readLocationSelection(empty)).toBeNull()
  })

  // The picker is rendered from the store, so the two agree in the ordinary
  // case. What they can disagree about is another tab, which shares this
  // cookie and cannot tell this one it changed it — and a radius widened for
  // Stockholm must not come to rest on the city that tab picked.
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
      lat: 59.3293,
      lng: 18.0686,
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

  // `radius: undefined` is in the patch on purpose: merged over the current
  // search it clears an orphaned ?radius= left by an earlier location, which
  // would otherwise silently resize the restored one.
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

// Where the location comes from, now that a URL cannot carry one
// (VEN-1085): every filtered surface — the loader that primes a feed read,
// the component that renders it, the header control that labels it — asks
// this, so all of them search the same place.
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

  // There is no URL-wins case left to respect: toUrlFilters drops every geo
  // param, so a search reaching here cannot say where. One that somehow did
  // — a hand-built object, a caller passing the full filter set back in — is
  // overruled by the store rather than quietly filtering by coordinates the
  // viewer did not choose.
  it('overrules a location that reached the search some other way', () => {
    expect(
      withStoredLocation({ lat: 55.6, lng: 13, city: 'Malmö' }, STOCKHOLM),
    ).toEqual({
      ...geoFilterPatch(59.3293, 18.0686, 'Stockholm'),
      radius: undefined,
    })
  })

  // Anywhere is a choice, and "never chose" is nothing to apply — in both
  // cases the control is right to read Anywhere.
  it('applies neither an explicit Anywhere nor an absent selection', () => {
    expect(withStoredLocation({ q: 'drone' }, { kind: 'anywhere' })).toEqual({
      q: 'drone',
    })
    expect(withStoredLocation({ q: 'drone' }, null)).toEqual({
      q: 'drone',
    })
  })

  // The radius rides along, so the picker beside the label offers the size
  // the stored location was last searched at rather than the default.
  it('carries the stored radius with the location it sizes', () => {
    expect(withStoredLocation({}, { ...STOCKHOLM, radiusKm: 100 }).radius).toBe(
      100,
    )
  })
})

// Since the location left the URL (VEN-1085) a pick is not a navigation, so
// nothing re-renders by itself: the store has to say when it changed. This is
// the signal the header control, the feed and the map all hang off.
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
    // Through saveLocationSelection, so the radius picker's write is heard
    // like any other.
    saveLocationRadius(100, { lat: 59.3293, lng: 18.0686 }, jar)
    expect(changes).toBe(3)
    clearLocationSelection(jar)
    expect(changes).toBe(4)

    stop()
    saveLocationSelection({ kind: 'anywhere' }, jar)
    expect(changes).toBe(4)
  })

  // A write the parse gate refuses stores nothing, so there is nothing to
  // hear about — and a subscriber that re-read on it would find the previous
  // selection and re-render for no reason.
  it('says nothing when the write was refused', () => {
    const jar = memoryJar()
    let changes = 0
    const stop = subscribeToLocationSelection(() => {
      changes += 1
    })
    // 0,0 is the missing-coordinate sentinel, which usableCoords rejects.
    saveLocationSelection({ kind: 'near-me', lat: 0, lng: 0 }, jar)
    expect(readLocationSelection(jar)).toBeNull()
    expect(changes).toBe(0)
    stop()
  })

  // Every subscriber hears it, and one unsubscribing mid-announcement does
  // not stop the rest from being told (the set is copied before the walk).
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
