import { describe, expect, it } from 'vitest'
import {
  parseLocationSelection,
  readLocationSelection,
  saveLocationSelection,
  storedLocationPatch,
} from './location-selection'
import type { StorageLike } from '#/lib/client-prefs'

function memoryStorage(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  }
}

describe('location selection (VEN-1047)', () => {
  it('round-trips a picked city', () => {
    const storage = memoryStorage()
    saveLocationSelection(
      { kind: 'city', lat: 59.3293, lng: 18.0686, city: 'Stockholm' },
      storage,
    )
    expect(readLocationSelection(storage)).toEqual({
      kind: 'city',
      lat: 59.3293,
      lng: 18.0686,
      city: 'Stockholm',
    })
  })

  it('round-trips a near-me grant with its coordinates', () => {
    const storage = memoryStorage()
    saveLocationSelection({ kind: 'near-me', lat: 55.6, lng: 13.0 }, storage)
    expect(readLocationSelection(storage)).toEqual({
      kind: 'near-me',
      lat: 55.6,
      lng: 13.0,
    })
  })

  it('round-trips an explicit Anywhere, which is a selection of its own', () => {
    const storage = memoryStorage()
    saveLocationSelection({ kind: 'anywhere' }, storage)
    expect(readLocationSelection(storage)).toEqual({ kind: 'anywhere' })
  })

  it('normalizes coordinates to the URL precision, like SavedRegion', () => {
    const storage = memoryStorage()
    saveLocationSelection(
      { kind: 'near-me', lat: 55.600001234, lng: 13.000009876 },
      storage,
    )
    expect(readLocationSelection(storage)).toEqual({
      kind: 'near-me',
      lat: 55.6,
      lng: 13,
    })
  })

  it('reads nothing from an empty store', () => {
    expect(readLocationSelection(memoryStorage())).toBeNull()
  })

  it('clears with null', () => {
    const storage = memoryStorage()
    saveLocationSelection({ kind: 'anywhere' }, storage)
    saveLocationSelection(null, storage)
    expect(readLocationSelection(storage)).toBeNull()
  })

  // The stored payload is untrusted: a hand-edited value, a stale schema, or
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
    const storage = memoryStorage()
    storage.setItem('atoll:location', raw)
    expect(readLocationSelection(storage)).toBeNull()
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

describe('storedLocationPatch', () => {
  it('turns a stored city into the geo params the filter bar writes', () => {
    expect(
      storedLocationPatch({
        kind: 'city',
        lat: 59.3293,
        lng: 18.0686,
        city: 'Stockholm',
      }),
    ).toEqual({ lat: 59.3293, lng: 18.0686, city: 'Stockholm' })
  })

  it('turns stored near-me coordinates into unlabeled geo params', () => {
    // city is explicitly undefined, the geoFilterPatch contract: spread into
    // a merge it must clear a stale label rather than keep it.
    expect(storedLocationPatch({ kind: 'near-me', lat: 55.6, lng: 13 })).toEqual(
      { lat: 55.6, lng: 13, city: undefined },
    )
  })

  it('applies nothing for Anywhere or an absent selection', () => {
    expect(storedLocationPatch({ kind: 'anywhere' })).toBeNull()
    expect(storedLocationPatch(null)).toBeNull()
  })
})
