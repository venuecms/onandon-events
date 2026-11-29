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
    // Finishing with a blank form is allowed and dismissing is an answer, so
    // without this a viewer who declined would meet the gate on every visit —
    // and Back off /welcome would land them on it again.
    expect(needsWelcome({ ...blank, onboarded: true })).toBe(false)
  })
})

// VEN-1087: the gate above answers "does this device still need setting up".
// This one answers the question the signed-out landing page has, which has a
// third outcome — a visitor who has been through onboarding is done with
// /welcome *and* has no feed to show.
describe('landingRedirect', () => {
  const BERLIN = { lat: 52.52, lng: 13.405 }
  const blank: WelcomeGate = {
    onboarded: false,
    region: null,
    interests: [],
  }

  it('sends a visitor who has onboarded to the listing', () => {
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

  it('still sends a visitor with an empty device to setup first', () => {
    // Order matters: /welcome is the answer for a viewer who has not been
    // through it, whatever this rule would say next.
    expect(landingRedirect(blank)).toBe('/welcome')
  })

  it('leaves a visitor who has picks but never onboarded on the page', () => {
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
})

// VEN-1101: the third question off the same gate — where a sign-in lands.
// Signing in is what makes For You answerable, so the listing can never be the
// answer here, however the other two rules read.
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
    // The whole of VEN-1101: the search page is the page you get for having no
    // account, and landingRedirect sends an onboarded *signed-out* visitor
    // there. A sign-in that inherited that answer — or the URL it left the
    // viewer on — landed them on search with an account in hand.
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
    saveRegion({ lat: 52.52, lng: 13.405 }, storage)
    saveInterests(['jazz'], storage)
    expect(readWelcomeGate(storage)).toEqual({
      onboarded: true,
      region: { lat: 52.52, lng: 13.405 },
      interests: ['jazz'],
    })
  })

  it('answers for a device with no storage at all (SSR, privacy mode)', () => {
    // Every caller reads it on a click or in an effect, but a gate that threw
    // during a server render would take the page down rather than the feature.
    expect(readWelcomeGate(null)).toEqual({
      onboarded: false,
      region: null,
      interests: [],
    })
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

describe('railRegion', () => {
  const DEVICE = { lat: 59.3293, lng: 18.0686, city: 'Stockholm' }
  const ACCOUNT = { lat: 52.52, lng: 13.405, city: 'Berlin' }

  it('prefers the device, which is where the pick was most recently made', () => {
    expect(railRegion(DEVICE, { region: ACCOUNT, interests: [] })).toEqual(
      DEVICE,
    )
  })

  // The case the rail used to get from the server: a viewer who onboarded on
  // another browser, where this localStorage knows nothing about them.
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
