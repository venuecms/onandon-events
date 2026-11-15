import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTestEvent } from '@atoll/core/test/event'
import { usePgStore } from '@atoll/core/test/store-fixture'
import { cdnPolicy, freshApp } from '../test/fresh-app.ts'
import type { FollowSuggestionsData, OnboardingCatalog } from '@atoll/contracts'
import type { ApiApp } from '../app.ts'

// The public legs only. Both server fns resolve the viewer alongside these
// reads — their follows, their saved region, whether they are signed in at all
// — and none of that may reach a shared entry. What is left is exactly the
// half that caches, which is why these routes can carry `publicCache()` while
// the fns they come from never called `cachePublicly()`.

const NOW = Date.parse('2026-10-03T12:00:00.000Z')
const SIDECAR = 'did:plc:sidecar'
const BARE = 'did:plc:bare'

function musicEvent(did: string, rkey: string, locality: string) {
  return makeTestEvent(did, rkey, {
    name: `Event ${rkey}`,
    createdAt: '2026-10-01T00:00:00.000Z',
    startsAt: '2026-10-04T20:00:00.000Z',
    locations: [
      {
        name: 'Fylkingen',
        locality,
        country: 'SE',
        latitude: '59.315',
        longitude: '18.032',
      },
    ],
    tags: ['music', 'concert'],
  })
}

let app: ApiApp

afterEach(() => {
  vi.restoreAllMocks()
})

// Only accounts holding a venue sidecar are offerable — the same gate the
// signed-in rail applies — so one publisher gets extras and one does not.
async function seed() {
  app = await freshApp()
  const store = await import('@atoll/core/events/store')
  await store.upsertEvents([
    musicEvent(SIDECAR, 'sc1', 'Stockholm'),
    musicEvent(SIDECAR, 'sc2', 'Stockholm'),
    musicEvent(BARE, 'b1', 'Malmö'),
  ])
  await store.upsertExtras(
    { did: SIDECAR, rkey: 'sc1' },
    { artists: [], venueName: 'Fylkingen' },
  )
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    Response.json({ handle: 'fylkingen.example', displayName: 'Fylkingen' }),
  )
}

describe('GET /v1/onboarding against a populated store', () => {
  usePgStore({ nowMs: NOW })

  beforeEach(seed)

  it('resolves packs from the publishers holding a sidecar', async () => {
    const response = await app.request('/v1/onboarding')

    expect(response.status).toBe(200)
    const body = (await response.json()) as OnboardingCatalog
    expect(body.degraded).toBe(false)
    expect(body.packs.map((p) => p.slug)).toContain('music')
    const music = body.packs.find((p) => p.slug === 'music')
    expect(music?.venues.map((v) => v.did)).toEqual([SIDECAR])
  })

  // Keys rather than words: this payload is cached and shared across
  // languages, so a translated title would be one viewer's language written
  // into every viewer's entry.
  it('names its packs with catalog keys', async () => {
    const body = (await (
      await app.request('/v1/onboarding')
    ).json()) as OnboardingCatalog

    expect(body.packs.map((p) => p.titleKey)).toContain('pack.music.title')
  })

  it('offers the index’s own tags as interests', async () => {
    const body = (await (
      await app.request('/v1/onboarding')
    ).json()) as OnboardingCatalog

    expect(body.interestOptions.map((o) => o.value)).toEqual(
      expect.arrayContaining(['music', 'concert']),
    )
  })

  // The curated list leads, because this step has no search box and the
  // store's own localities alone would be at the mercy of whoever publishes
  // most.
  it('leads its cities with the curated list', async () => {
    const { DEFAULT_CITIES } = await import('@atoll/core/events/cities')

    const body = (await (
      await app.request('/v1/onboarding')
    ).json()) as OnboardingCatalog

    expect(body.cityOptions[0].value).toBe(DEFAULT_CITIES[0].value)
  })

  it('holds a resolved catalog at the edge', async () => {
    expect(cdnPolicy(await app.request('/v1/onboarding'))).toContain('s-maxage')
  })

  it('carries nothing about who is asking', async () => {
    const body = (await (
      await app.request('/v1/onboarding')
    ).json()) as OnboardingCatalog

    expect(body).not.toHaveProperty('signedIn')
    expect(body).not.toHaveProperty('followedDids')
    expect(body).not.toHaveProperty('prefs')
  })
})

describe('GET /v1/onboarding against a cold store', () => {
  usePgStore({ nowMs: NOW })

  // Step 1 survives a cold or failing index whole: its cities are curated,
  // not scanned. But nothing about it is worth pinning at the edge.
  it('still offers the curated cities, and leaves them dynamic', async () => {
    const response = await (await freshApp()).request('/v1/onboarding')

    expect(response.status).toBe(200)
    const body = (await response.json()) as OnboardingCatalog
    expect(body.packs).toEqual([])
    expect(body.interestOptions).toEqual([])
    expect(body.cityOptions.length).toBeGreaterThan(0)
    expect(cdnPolicy(response)).toBeNull()
  })
})

describe('GET /v1/onboarding/follow-suggestions', () => {
  usePgStore({ nowMs: NOW })

  beforeEach(seed)

  it('offers the sidecar publishers and nobody else', async () => {
    const response = await app.request('/v1/onboarding/follow-suggestions')

    expect(response.status).toBe(200)
    const body = (await response.json()) as FollowSuggestionsData
    expect(body.degraded).toBe(false)
    expect(body.suggestions.map((s) => s.did)).toEqual([SIDECAR])
    expect(cdnPolicy(response)).toContain('s-maxage')
  })

  it('is the ranking the store rows and the ranker produce for no viewer', async () => {
    const { loadFollowCandidateRows } = await import('@atoll/core/events/store')
    const { FOLLOW_CANDIDATE_CAP, rankFollowCandidates } =
      await import('@atoll/core/onboarding/suggestions')
    const near = { lat: 59.3293, lng: 18.0686 }
    const expected = rankFollowCandidates(
      await loadFollowCandidateRows(near, FOLLOW_CANDIDATE_CAP),
      [],
      '',
    )

    const response = await app.request(
      '/v1/onboarding/follow-suggestions?lat=59.3293&lng=18.0686',
    )

    const body = (await response.json()) as FollowSuggestionsData
    expect(body.suggestions.map((s) => s.did)).toEqual(
      expected.map((c) => c.did),
    )
    expect(body.suggestions.map((s) => s.city)).toEqual(
      expected.map((c) => c.city),
    )
  })

  // The device's region is viewer input read off localStorage, so anything
  // unreadable is "no region" rather than a bad request — this reads a public
  // rail, and a stale device value must not fail the page.
  it('takes an unreadable region as no region at all', async () => {
    const response = await app.request(
      '/v1/onboarding/follow-suggestions?lat=notanumber',
    )

    expect(response.status).toBe(200)
    expect(
      ((await response.json()) as FollowSuggestionsData).suggestions.map(
        (s) => s.did,
      ),
    ).toEqual([SIDECAR])
  })
})

describe('GET /v1/onboarding/follow-suggestions against a cold store', () => {
  usePgStore({ nowMs: NOW })

  it('answers an empty rail and leaves it dynamic', async () => {
    const response = await (
      await freshApp()
    ).request('/v1/onboarding/follow-suggestions')

    expect(response.status).toBe(200)
    expect((await response.json()) as FollowSuggestionsData).toEqual({
      suggestions: [],
      degraded: false,
    })
    expect(cdnPolicy(response)).toBeNull()
  })
})
