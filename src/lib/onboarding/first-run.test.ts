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
  readInterests,
  readRegion,
  saveInterests,
  saveRegion,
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

// VEN-1063. A separate flag from the onboarded one: the explainer is shown
// by the header control, which a viewer who never opens /welcome still sees,
// and dismissing one must not answer for the other.
describe('location explainer flag', () => {
  it('round-trips through storage', () => {
    const storage = fakeStorage()
    expect(locationPromptSeen(storage)).toBe(false)
    markLocationPromptSeen(storage)
    expect(locationPromptSeen(storage)).toBe(true)
  })

  it('treats missing storage (SSR, privacy mode) as not yet seen', () => {
    expect(locationPromptSeen(null)).toBe(false)
    // Must not throw — there is nowhere to write, so the ask holds for this
    // page only, which is the right way for a preference to fail.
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

  // Both flags mark the device rather than the account: the next viewer of a
  // shared browser has already seen the explainer, and re-asking them would
  // be a modal over a page they did not just arrive at.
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
    signedIn: false,
    onboarded: false,
    region: null,
    interests: [],
  }

  describe('signed out', () => {
    it('sends a visitor with nothing on the device to the setup screen', () => {
      expect(needsWelcome(blank)).toBe(true)
    })

    it('leaves a visitor who picked a region or an interest alone', () => {
      expect(needsWelcome({ ...blank, region: BERLIN })).toBe(false)
      expect(needsWelcome({ ...blank, interests: ['jazz'] })).toBe(false)
    })

    it('ignores the account half, which signed out is nobody else’s', () => {
      // A shared browser's previous viewer is signed out of, not out of
      // existence: clearSavedPicks empties the device on the way out, and a
      // leftover payload must not stand in for picks this visitor made.
      expect(
        needsWelcome({
          ...blank,
          followedDids: ['did:plc:venue'],
          accountPicks: { region: BERLIN, interests: ['jazz'] },
        }),
      ).toBe(true)
    })
  })

  describe('signed in', () => {
    const signedIn: WelcomeGate = {
      ...blank,
      signedIn: true,
      followedDids: [],
      accountPicks: null,
    }

    it('sends a viewer with no follows and no picks to the setup screen', () => {
      expect(needsWelcome(signedIn)).toBe(true)
    })

    it('still sends one who follows nobody, picks or not', () => {
      // Either leg missing is enough: a region with no follows is a feed with
      // nothing in it, and follows with no region is a feed about nowhere.
      expect(needsWelcome({ ...signedIn, region: BERLIN })).toBe(true)
      expect(
        needsWelcome({ ...signedIn, followedDids: ['did:plc:venue'] }),
      ).toBe(true)
    })

    it('leaves a viewer with both legs set up alone', () => {
      expect(
        needsWelcome({
          ...signedIn,
          region: BERLIN,
          followedDids: ['did:plc:venue'],
        }),
      ).toBe(false)
    })

    it('counts the account’s copy of the picks, so a new browser passes', () => {
      // The whole reason the account holds them: the device this viewer is on
      // has never seen the setup screen, and their picks are not device state.
      expect(
        needsWelcome({
          ...signedIn,
          followedDids: ['did:plc:venue'],
          accountPicks: { region: BERLIN, interests: [] },
        }),
      ).toBe(false)
      expect(
        needsWelcome({
          ...signedIn,
          followedDids: ['did:plc:venue'],
          accountPicks: { region: null, interests: ['jazz'] },
        }),
      ).toBe(false)
    })
  })

  it('takes the onboarded flag as the final answer', () => {
    // Finishing with a blank form is allowed and dismissing is an answer, so
    // without this a viewer who declined would meet the gate on every visit —
    // and Back off /welcome would land them on it again.
    expect(needsWelcome({ ...blank, onboarded: true })).toBe(false)
    expect(
      needsWelcome({
        ...blank,
        signedIn: true,
        onboarded: true,
        followedDids: [],
        accountPicks: null,
      }),
    ).toBe(false)
  })
})

// VEN-1087: the gate above answers "does this viewer still need setting up".
// This one answers the question the landing page actually has, which has a
// third outcome — a signed-out viewer who has been through onboarding is done
// with /welcome *and* has no feed to show, so neither of the old two answers
// was right for them.
describe('landingRedirect', () => {
  const BERLIN = { lat: 52.52, lng: 13.405 }
  const blank: WelcomeGate = {
    signedIn: false,
    onboarded: false,
    region: null,
    interests: [],
  }

  it('sends a signed-out viewer who has onboarded to the listing', () => {
    // The page they would otherwise land on is the hero and its three public
    // columns: no feed of their own, because a feed needs an account to
    // compose one from, and no offer of setup either, because they have
    // already answered it. The listing is every event there is, around the
    // location they picked (which the store holds, not the URL) and with the
    // controls to change it.
    expect(landingRedirect({ ...blank, onboarded: true })).toBe('/events')
    expect(landingRedirect({ ...blank, onboarded: true, region: BERLIN })).toBe(
      '/events',
    )
  })

  it('still sends a signed-out viewer with an empty device to setup first', () => {
    // Order matters: /welcome is the answer for a viewer who has not been
    // through it, whatever this rule would say next.
    expect(landingRedirect(blank)).toBe('/welcome')
  })

  it('leaves a signed-out viewer who has picks but never onboarded on the page', () => {
    // One way to be this viewer: /welcome writes each pick as it is made, so
    // leaving that screen through a pack's venue link — rather than through
    // "Show me events", which sets the flag — is a device with picks on it
    // and the offer still unanswered. needsWelcome lets them through, and the
    // hero's nudge is the only route back into setup, so bouncing them to the
    // listing would take it away from them.
    //
    // (The header's city picker does not make one: it writes the location
    // cookie, not this region — saveRegion has a single caller, and it is the
    // setup screen.)
    expect(landingRedirect({ ...blank, region: BERLIN })).toBeNull()
    expect(landingRedirect({ ...blank, interests: ['jazz'] })).toBeNull()
  })

  it('never redirects a signed-in viewer off their own feed', () => {
    // For You is theirs, set up or not — and an onboarded one is exactly who
    // it was composed for.
    const signedIn: WelcomeGate = {
      ...blank,
      signedIn: true,
      onboarded: true,
      followedDids: ['did:plc:venue'],
      accountPicks: { region: BERLIN, interests: [] },
    }
    expect(landingRedirect(signedIn)).toBeNull()
    expect(landingRedirect({ ...signedIn, followedDids: [] })).toBeNull()
  })

  it('still sends a signed-in viewer with nothing set up to the setup screen', () => {
    expect(
      landingRedirect({
        ...blank,
        signedIn: true,
        followedDids: [],
        accountPicks: null,
      }),
    ).toBe('/welcome')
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
