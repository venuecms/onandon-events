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
  saveLocationSelection,
  storedLocationPatch,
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
    saveLocationSelection({ kind: 'city', lat: 0, lng: 0, city: 'Null I.' }, jar)
    saveLocationSelection({ kind: 'city', lat: 52.52, lng: 13.405, city: ' ' }, jar)
    expect(readLocationSelection(jar)?.kind).toBe('city')
    expect(
      readLocationSelection(jar) && 'city' in readLocationSelection(jar)!
        ? (readLocationSelection(jar) as { city: string }).city
        : null,
    ).toBe('Stockholm')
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
})

describe('readCookieValue', () => {
  it('finds the named cookie among others, decoded', () => {
    const header = `a=1; ${LOCATION_COOKIE}=${encodeURIComponent('{"kind":"anywhere"}')}; b=2`
    expect(readCookieValue(header, LOCATION_COOKIE)).toBe('{"kind":"anywhere"}')
  })

  it('answers null for an absent cookie or a broken encoding', () => {
    expect(readCookieValue('a=1; b=2', LOCATION_COOKIE)).toBeNull()
    expect(readCookieValue(`${LOCATION_COOKIE}=%E0%A4%A`, LOCATION_COOKIE)).toBeNull()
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
    expect(storedLocationPatch({ kind: 'near-me', lat: 55.6, lng: 13 })).toEqual(
      geoFilterPatch(55.6, 13),
    )
  })

  it('applies nothing for Anywhere or an absent selection', () => {
    expect(storedLocationPatch({ kind: 'anywhere' })).toBeNull()
    expect(storedLocationPatch(null)).toBeNull()
  })
})

describe('locationSelectionOfRegion', () => {
  it('reads a named region as a city pick and a nameless one as near-me', () => {
    expect(
      locationSelectionOfRegion({ lat: 59.3293, lng: 18.0686, city: 'Stockholm' }),
    ).toEqual({ kind: 'city', lat: 59.3293, lng: 18.0686, city: 'Stockholm' })
    expect(locationSelectionOfRegion({ lat: 55.6, lng: 13 })).toEqual({
      kind: 'near-me',
      lat: 55.6,
      lng: 13,
    })
  })
})
