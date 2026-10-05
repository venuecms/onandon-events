import { describe, expect, it } from 'vitest'
import {
  MAX_INTERESTS,
  isOnboarded,
  markOnboarded,
  clearSavedPicks,
  parseRegion,
  readInterests,
  readRegion,
  saveInterests,
  saveRegion,
} from './first-run'
import type { StorageLike } from '#/lib/client-prefs'

function fakeStorage(initial: Record<string, string> = {}): StorageLike & {
  data: Map<string, string>
} {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  }
}

describe('onboarded flag', () => {
  it('round-trips through storage', () => {
    const storage = fakeStorage()
    expect(isOnboarded(storage)).toBe(false)
    markOnboarded(storage)
    expect(isOnboarded(storage)).toBe(true)
  })

  it('treats missing storage (SSR, privacy mode) as not onboarded', () => {
    expect(isOnboarded(null)).toBe(false)
    // Must not throw — there is nowhere to write.
    markOnboarded(null)
  })

  it('survives a storage that throws', () => {
    const throwing: StorageLike = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('quota')
      },
      removeItem: () => {
        throw new Error('denied')
      },
    }
    expect(isOnboarded(throwing)).toBe(false)
    markOnboarded(throwing)
  })
})

describe('interests', () => {
  it('round-trips a normalized tag list', () => {
    const storage = fakeStorage()
    saveInterests([' Jazz ', 'art', 'jazz', ''], storage)
    expect(readInterests(storage)).toEqual(['Jazz', 'art'])
  })

  it('clears storage when saving an empty list', () => {
    const storage = fakeStorage()
    saveInterests(['art'], storage)
    saveInterests([], storage)
    expect(readInterests(storage)).toEqual([])
    expect(storage.data.size).toBe(0)
  })

  it('caps the list at MAX_INTERESTS on both write and read', () => {
    const storage = fakeStorage()
    const many = Array.from({ length: MAX_INTERESTS + 5 }, (_, i) => `tag${i}`)
    saveInterests(many, storage)
    expect(readInterests(storage)).toHaveLength(MAX_INTERESTS)
  })

  it('reads corrupt or foreign payloads as empty', () => {
    expect(
      readInterests(fakeStorage({ 'atoll:interests': 'not json' })),
    ).toEqual([])
    expect(
      readInterests(fakeStorage({ 'atoll:interests': '{"a":1}' })),
    ).toEqual([])
    expect(
      readInterests(fakeStorage({ 'atoll:interests': '[1,2,{"x":3}]' })),
    ).toEqual([])
    expect(readInterests(null)).toEqual([])
  })
})

describe('region', () => {
  it('round-trips through storage', () => {
    const storage = fakeStorage()
    saveRegion({ lat: 52.52, lng: 13.405, city: 'Berlin' }, storage)
    expect(readRegion(storage)).toEqual({
      lat: 52.52,
      lng: 13.405,
      city: 'Berlin',
    })
  })

  it('clears with null', () => {
    const storage = fakeStorage()
    saveRegion({ lat: 1, lng: 2 }, storage)
    saveRegion(null, storage)
    expect(readRegion(storage)).toBeNull()
  })

  it('reads a missing or corrupt value as null', () => {
    expect(readRegion(fakeStorage())).toBeNull()
    expect(readRegion(fakeStorage({ 'atoll:region': 'not json' }))).toBeNull()
    expect(readRegion(fakeStorage({ 'atoll:region': '[1,2]' }))).toBeNull()
  })

  it('rejects out-of-range or non-numeric coordinates', () => {
    expect(parseRegion({ lat: 91, lng: 0 })).toBeNull()
    expect(parseRegion({ lat: 0, lng: -181 })).toBeNull()
    expect(parseRegion({ lat: '52', lng: 13 })).toBeNull()
    expect(parseRegion({ lat: Number.NaN, lng: 13 })).toBeNull()
    expect(parseRegion(null)).toBeNull()
  })

  it('drops an unusable city instead of the whole region', () => {
    expect(parseRegion({ lat: 1, lng: 2, city: '  ' })).toEqual({
      lat: 1,
      lng: 2,
    })
    expect(parseRegion({ lat: 1, lng: 2, city: 42 })).toEqual({
      lat: 1,
      lng: 2,
    })
  })
})

describe('clearSavedPicks', () => {
  it('removes region and interests but keeps the onboarded flag', () => {
    const storage = fakeStorage()
    markOnboarded(storage)
    saveInterests(['music'], storage)
    saveRegion({ lat: 1, lng: 2 }, storage)
    clearSavedPicks(storage)
    expect(readInterests(storage)).toEqual([])
    expect(readRegion(storage)).toBeNull()
    expect(isOnboarded(storage)).toBe(true)
  })
})

describe('coordinate rounding', () => {
  it('stores regions at URL precision so copies compare equal', () => {
    expect(parseRegion({ lat: 52.520008, lng: 13.404954 })).toEqual({
      lat: 52.52,
      lng: 13.405,
    })
  })
})
