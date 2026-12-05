import { describe, expect, it } from 'vitest'
import {
  MAX_INTERESTS,
  isOnboarded,
  locationPromptSeen,
  markLocationPromptSeen,
  markOnboarded,
  clearSavedPicks,
  landingRedirect,
  needsWelcome,
  parseRegion,
  railRegion,
  readInterests,
  readRegion,
  readWelcomeGate,
  saveInterests,
  saveRegion,
  signInLanding,
} from './first-run'
import type { StorageLike } from '#/lib/client-prefs'
import type { WelcomeGate } from './first-run'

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
    saveRegion({ lat: 52.52, lng: 13.41, city: 'Berlin' }, storage)
    expect(readRegion(storage)).toEqual({
      lat: 52.52,
      lng: 13.41,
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

describe('location explainer flag', () => {
  it('round-trips through storage', () => {
    const storage = fakeStorage()
    expect(locationPromptSeen(storage)).toBe(false)
    markLocationPromptSeen(storage)
    expect(locationPromptSeen(storage)).toBe(true)
  })

  it('treats missing storage (SSR, privacy mode) as not yet seen', () => {
    expect(locationPromptSeen(null)).toBe(false)
    markLocationPromptSeen(null)
  })

  it('is independent of the onboarded flag', () => {
    const storage = fakeStorage()
    markOnboarded(storage)
    expect(locationPromptSeen(storage)).toBe(false)
    markLocationPromptSeen(storage)
    expect(isOnboarded(storage)).toBe(true)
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

  it('keeps the location explainer flag too', () => {
    const storage = fakeStorage()
    markLocationPromptSeen(storage)
    clearSavedPicks(storage)
    expect(locationPromptSeen(storage)).toBe(true)
  })
})

describe('needsWelcome', () => {
  const BERLIN = { lat: 52.52, lng: 13.405 }
  const blank: WelcomeGate = {
    onboarded: false,
    region: null,
    interests: [],
  }

  it('sends a visitor with nothing on the device to the setup screen', () => {
    expect(needsWelcome(blank)).toBe(true)
  })

  it('leaves a visitor who picked a region or an interest alone', () => {
    expect(needsWelcome({ ...blank, region: BERLIN })).toBe(false)
    expect(needsWelcome({ ...blank, interests: ['jazz'] })).toBe(false)
  })

  it('takes the onboarded flag as the final answer', () => {
    expect(needsWelcome({ ...blank, onboarded: true })).toBe(false)
  })
})

describe('landingRedirect', () => {
  const BERLIN = { lat: 52.52, lng: 13.405 }
  const blank: WelcomeGate = {
    onboarded: false,
    region: null,
    interests: [],
  }

  it('sends a visitor who has onboarded to the listing', () => {
    expect(landingRedirect({ ...blank, onboarded: true })).toBe('/events')
    expect(landingRedirect({ ...blank, onboarded: true, region: BERLIN })).toBe(
      '/events',
    )
  })

  it('still sends a visitor with an empty device to setup first', () => {
    expect(landingRedirect(blank)).toBe('/welcome')
  })

  it('leaves a visitor who has picks but never onboarded on the page', () => {
    expect(landingRedirect({ ...blank, region: BERLIN })).toBeNull()
    expect(landingRedirect({ ...blank, interests: ['jazz'] })).toBeNull()
  })
})

describe('signInLanding', () => {
  const BERLIN = { lat: 52.52, lng: 13.405 }
  const blank: WelcomeGate = {
    onboarded: false,
    region: null,
    interests: [],
  }

  it('lands every sign-in on For You', () => {
    expect(signInLanding({ ...blank, onboarded: true })).toBe('/')
    expect(signInLanding({ ...blank, region: BERLIN })).toBe('/')
    expect(signInLanding({ ...blank, interests: ['jazz'] })).toBe('/')
  })

  it('sets up a device that has never been through it first', () => {
    expect(signInLanding(blank)).toBe('/welcome')
  })

  it('never answers the listing, whatever the device holds', () => {
    for (const onboarded of [false, true]) {
      for (const region of [null, BERLIN]) {
        for (const interests of [[], ['jazz']]) {
          expect(signInLanding({ onboarded, region, interests })).not.toBe(
            '/events',
          )
        }
      }
    }
  })
})

describe('readWelcomeGate', () => {
  it('reads all three answers off one device', () => {
    const storage = fakeStorage()
    expect(readWelcomeGate(storage)).toEqual({
      onboarded: false,
      region: null,
      interests: [],
    })
    markOnboarded(storage)
    saveRegion({ lat: 52.52, lng: 13.41 }, storage)
    saveInterests(['jazz'], storage)
    expect(readWelcomeGate(storage)).toEqual({
      onboarded: true,
      region: { lat: 52.52, lng: 13.41 },
      interests: ['jazz'],
    })
  })

  it('answers for a device with no storage at all (SSR, privacy mode)', () => {
    expect(readWelcomeGate(null)).toEqual({
      onboarded: false,
      region: null,
      interests: [],
    })
  })
})

describe('coordinate rounding', () => {
  it('stores regions on the grid the readers filter by', () => {
    expect(parseRegion({ lat: 52.520008, lng: 13.404954 })).toEqual({
      lat: 52.52,
      lng: 13.4,
    })
  })

  it('refuses a coordinate that grids onto the 0,0 sentinel', () => {
    expect(parseRegion({ lat: 0.004, lng: -0.002 })).toBeNull()
    expect(parseRegion({ lat: 0.02, lng: -0.002 })).toEqual({
      lat: 0.02,
      lng: 0,
    })
  })
})

describe('railRegion', () => {
  const DEVICE = { lat: 59.3293, lng: 18.0686, city: 'Stockholm' }
  const ACCOUNT = { lat: 52.52, lng: 13.405, city: 'Berlin' }

  it('prefers the device, which is where the pick was most recently made', () => {
    expect(railRegion(DEVICE, { region: ACCOUNT, interests: [] })).toEqual(
      DEVICE,
    )
  })

  it('falls back to the account copy on a device that has none', () => {
    expect(railRegion(null, { region: ACCOUNT, interests: [] })).toEqual(
      ACCOUNT,
    )
  })

  it('is no region when neither knows one', () => {
    expect(railRegion(null, null)).toBeNull()
    expect(railRegion(null, { region: null, interests: ['noise'] })).toBeNull()
  })
})
