import { describe, expect, it } from 'vitest'
import {
  MAX_INTERESTS,
  isOnboarded,
  markOnboarded,
  readInterests,
  saveInterests,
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
