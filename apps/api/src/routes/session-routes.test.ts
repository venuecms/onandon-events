import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EventNotOwnedError,
  GeocodeBusyError,
  GeocodeUnavailableError,
  SignInRequiredError,
  SubjectNotFoundError,
  UnlistableEventError,
  VenueNotOwnedError,
} from '@onandon/events-core/errors'
import {
  readForYou,
  readForYouEarlier,
  readForYouFiltered,
  readSaved,
} from '@onandon/events-core/curation/for-you'
import { submitFollow, submitSave } from '@onandon/events-core/curation/submit'
import {
  readAccountActivity,
  readActivity,
} from '@onandon/events-core/activity/read'
import { readViewerEventState } from '@onandon/events-core/viewer/read'
import { submitRsvp } from '@onandon/events-core/rsvp/submit'
import { createEvent } from '@onandon/events-core/events/create'
import { deleteOwnEvent } from '@onandon/events-core/events/delete'
import { geocodePlaces } from '@onandon/events-core/geo/geocode'
import {
  submitDiscoveryPrefs,
  submitFollowPack,
} from '@onandon/events-core/onboarding/submit'
import { readOnboardingViewer } from '@onandon/events-core/onboarding/viewer'
import {
  readVenueViewer,
  submitVenueClaim,
} from '@onandon/events-core/venues/viewer'
import { readFollowedMapEvents } from '@onandon/events-core/map/read'
import { startLogin } from '@onandon/events-core/auth/login'
import { logout } from '@onandon/events-core/auth/logout'
import {
  VIEWER,
  VIEWER_DID,
  VIEWER_USER,
  appWith,
  del,
  get,
  post,
  sessionDown,
  signedIn,
  signedOut,
} from './session-fixture.ts'

// The routes, against stubbed readers. What each payload *means* is held by
// @onandon/events-core's own suites; what is held here is the HTTP contract on top of
// it — the path, which validator runs, what a signed-out request gets, and
// that none of it may be cached.

vi.mock('@onandon/events-core/curation/for-you', () => ({
  readSaved: vi.fn(),
  readForYou: vi.fn(),
  readForYouEarlier: vi.fn(),
  readForYouFiltered: vi.fn(),
}))
vi.mock('@onandon/events-core/curation/submit', () => ({
  submitSave: vi.fn(),
  submitFollow: vi.fn(),
}))
vi.mock('@onandon/events-core/activity/read', () => ({
  readActivity: vi.fn(),
  readAccountActivity: vi.fn(),
}))
vi.mock('@onandon/events-core/viewer/read', () => ({
  readViewerEventState: vi.fn(),
}))
vi.mock('@onandon/events-core/rsvp/submit', () => ({ submitRsvp: vi.fn() }))
vi.mock('@onandon/events-core/events/create', () => ({ createEvent: vi.fn() }))
vi.mock('@onandon/events-core/events/delete', () => ({
  deleteOwnEvent: vi.fn(),
}))
vi.mock('@onandon/events-core/geo/geocode', () => ({ geocodePlaces: vi.fn() }))
vi.mock('@onandon/events-core/onboarding/submit', () => ({
  submitDiscoveryPrefs: vi.fn(),
  submitFollowPack: vi.fn(),
}))
vi.mock('@onandon/events-core/onboarding/viewer', () => ({
  readOnboardingViewer: vi.fn(),
}))
vi.mock('@onandon/events-core/venues/viewer', () => ({
  readVenueViewer: vi.fn(),
  submitVenueClaim: vi.fn(),
}))
vi.mock('@onandon/events-core/map/read', () => ({
  readFollowedMapEvents: vi.fn(),
}))
vi.mock('@onandon/events-core/auth/login', () => ({ startLogin: vi.fn() }))
vi.mock('@onandon/events-core/auth/logout', () => ({ logout: vi.fn() }))

const PLACE = {
  label: 'Fylkingen, Torkel Knutssonsgatan 2, 118 25 Stockholm, Sweden',
  name: 'Fylkingen',
  latitude: '59.3157',
  longitude: '18.0506',
  locality: 'Stockholm',
  country: 'SE',
}

const DEGRADED_ACTIVITY = { signedIn: true, items: [], degraded: true }
const EMPTY_FEED = {
  signedIn: true,
  did: VIEWER_DID,
  items: [],
  followedDids: [],
  claimedVenues: [],
  friendsDegraded: false,
  degraded: false,
}
const EMPTY_SAVED = {
  signedIn: true,
  did: VIEWER_DID,
  items: [],
  unavailable: 0,
  complete: true,
  claimedVenues: [],
  degraded: false,
}
const SIGNED_OUT_VIEWER_STATE = {
  signedIn: false,
  rsvp: { status: null, rkey: null, degraded: false },
  curation: { saved: false, following: false, degraded: false },
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(readSaved).mockResolvedValue(EMPTY_SAVED)
  vi.mocked(readForYou).mockResolvedValue({
    feed: EMPTY_FEED,
    activity: { signedIn: true, items: [], degraded: false },
    modes: [],
    topics: [],
  })
  vi.mocked(readForYouEarlier).mockResolvedValue({
    signedIn: true,
    items: [],
    nextCursor: null,
    claimedVenues: [],
    degraded: false,
  })
  vi.mocked(readForYouFiltered).mockResolvedValue(EMPTY_FEED)
  vi.mocked(submitSave).mockResolvedValue({ saved: true })
  vi.mocked(submitFollow).mockResolvedValue({ following: true })
  vi.mocked(readActivity).mockResolvedValue(DEGRADED_ACTIVITY)
  vi.mocked(readAccountActivity).mockResolvedValue(DEGRADED_ACTIVITY)
  vi.mocked(readViewerEventState).mockResolvedValue(SIGNED_OUT_VIEWER_STATE)
  vi.mocked(submitRsvp).mockResolvedValue({
    status: 'going',
    rkey: 'r1',
    degraded: false,
  })
  vi.mocked(createEvent).mockResolvedValue({
    did: VIEWER_DID,
    rkey: '3kcompose',
    uri: `at://${VIEWER_DID}/community.lexicon.calendar.event/3kcompose`,
  })
  vi.mocked(deleteOwnEvent).mockResolvedValue(undefined)
  vi.mocked(geocodePlaces).mockResolvedValue({ places: [PLACE] })
  vi.mocked(readOnboardingViewer).mockResolvedValue({
    signedIn: true,
    followedDids: [],
    prefs: null,
  })
  vi.mocked(submitDiscoveryPrefs).mockResolvedValue(undefined)
  vi.mocked(submitFollowPack).mockResolvedValue({ followedDids: ['did:plc:v'] })
  vi.mocked(readVenueViewer).mockResolvedValue({
    signedIn: true,
    following: false,
    isOwner: false,
    ownerProfile: null,
  })
  vi.mocked(submitVenueClaim).mockResolvedValue({
    presence: { name: 'Fylkingen' },
    eventVenueName: null,
  })
  vi.mocked(readFollowedMapEvents).mockResolvedValue({
    total: 0,
    matched: 0,
    plottable: 0,
    plotted: 0,
    modes: [],
    pins: [],
    scope: 'followed',
  })
  vi.mocked(startLogin).mockResolvedValue({ ok: true, url: 'https://pds/auth' })
  vi.mocked(logout).mockResolvedValue({ setCookie: 'atoll_sid=; Max-Age=0' })
})

const CLAIM = { did: VIEWER_DID, name: 'Fylkingen' }

// Every route on this surface: how to call it, and the reader it stands in
// front of. One table, so a new route cannot be added without the cache
// policy, the 401 and the validator cases covering it too.
const ROUTES = [
  { path: '/v1/auth/session', reader: null },
  { path: '/v1/viewer', reader: null },
  { path: '/v1/viewer/locale', reader: null },
  { path: '/v1/saved', reader: readSaved },
  { path: '/v1/feed/for-you', reader: readForYou },
  { path: '/v1/feed/for-you/earlier', reader: readForYouEarlier },
  { path: '/v1/feed/for-you/filtered', reader: readForYouFiltered },
  { path: '/v1/activity', reader: readActivity },
  { path: `/v1/accounts/${VIEWER_DID}/activity`, reader: readAccountActivity },
  {
    path: `/v1/events/${VIEWER_DID}/abc/viewer-state`,
    reader: readViewerEventState,
  },
  { path: `/v1/venues/${VIEWER_DID}/viewer`, reader: readVenueViewer },
  { path: '/v1/onboarding/viewer', reader: readOnboardingViewer },
  { path: '/v1/map/events/followed', reader: readFollowedMapEvents },
] as const

const POSTS = [
  { path: '/v1/saves', body: { did: 'did:plc:v', rkey: 'r', saved: true } },
  { path: '/v1/follows', body: { did: 'did:plc:v', following: true } },
  { path: '/v1/rsvps', body: { did: 'did:plc:v', rkey: 'r', status: 'going' } },
  { path: '/v1/events', body: { name: 'Drone night', tags: ['drone'] } },
  { path: '/v1/geocode', body: { query: 'Fylkingen, Stockholm' } },
  { path: '/v1/onboarding/prefs', body: { region: null, interests: [] } },
  { path: '/v1/onboarding/follow-pack', body: { dids: ['did:plc:v'] } },
  { path: `/v1/venues/${VIEWER_DID}/claim`, body: CLAIM },
] as const

describe('every session route', () => {
  it.each(ROUTES)(
    'answers $path with no-store and no CDN policy',
    async ({ path }) => {
      const response = await appWith(signedIn()).request(get(path))

      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(response.headers.get('cdn-cache-control')).toBeNull()
    },
  )

  it.each(POSTS)('answers $path with no-store', async ({ path, body }) => {
    const response = await appWith(signedIn()).request(post(path, body))

    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  // The seam the whole surface is built on: a reader gets the session thunk,
  // never an already-awaited session, so it can start its public reads beside
  // the restore rather than after it.
  it.each(ROUTES.filter((r) => r.reader !== null))(
    'hands $path a session reader rather than a resolved session',
    async ({ path, reader }) => {
      await appWith(signedIn()).request(get(path))

      const [first] = vi.mocked(reader).mock.calls[0]
      expect(typeof first).toBe('function')
      await expect((first as () => Promise<unknown>)()).resolves.toBe(VIEWER)
    },
  )
})

describe('auth', () => {
  it('returns the authorization URL a login should navigate to', async () => {
    const response = await appWith(signedOut()).request(
      post('/v1/auth/login', { handle: 'viewer.example', returnTo: '/events' }),
    )

    expect(await response.json()).toEqual({ ok: true, url: 'https://pds/auth' })
    expect(startLogin).toHaveBeenCalledWith('viewer.example', '/events')
  })

  it('passes a returnTo that is not an app path through as undefined', async () => {
    await appWith(signedOut()).request(
      post('/v1/auth/login', {
        handle: 'viewer.example',
        returnTo: 'https://evil.example/steal',
      }),
    )

    expect(startLogin).toHaveBeenCalledWith('viewer.example', undefined)
  })

  it('clears the session cookie on logout and answers 204', async () => {
    const response = await appWith(signedIn()).request(
      post('/v1/auth/logout', {}),
    )

    expect(response.status).toBe(204)
    expect(response.headers.get('set-cookie')).toBe('atoll_sid=; Max-Age=0')
  })

  // The strict answer: the login page gates on this rather than on /v1/viewer,
  // or a cookie whose grant has died would redirect the viewer away from the
  // one page that can repair it.
  it('reports an active session from the restored grant, not the cookie', async () => {
    const active = await appWith(signedIn()).request(get('/v1/auth/session'))
    const inactive = await appWith(signedOut()).request(get('/v1/auth/session'))

    expect(await active.json()).toEqual({ active: true })
    expect(await inactive.json()).toEqual({ active: false })
  })

  it('answers /v1/viewer from the cheap app-session read', async () => {
    const response = await appWith(signedIn()).request(get('/v1/viewer'))

    expect(await response.json()).toEqual(VIEWER_USER)
  })

  it('answers null rather than 401 for a signed-out /v1/viewer', async () => {
    const response = await appWith(signedOut()).request(get('/v1/viewer'))

    expect(response.status).toBe(200)
    expect(await response.json()).toBeNull()
  })

  // Lenient, like getCurrentUser always was: an unreachable session store must
  // not take down every page render.
  it('answers null for /v1/viewer when the session store is down', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    const response = await appWith(sessionDown()).request(get('/v1/viewer'))

    expect(response.status).toBe(200)
    expect(await response.json()).toBeNull()
    error.mockRestore()
  })

  it('reads the locale off the request, not the viewer', async () => {
    const response = await appWith(signedOut()).request(
      new Request('http://api.test/v1/viewer/locale', {
        headers: { 'accept-language': 'sv-SE,sv;q=0.9' },
      }),
    )

    expect(await response.json()).toEqual({ locale: 'sv' })
  })
})

describe('the address lookup', () => {
  it('answers the places a signed-in viewer asked about', async () => {
    const response = await appWith(signedIn()).request(
      post('/v1/geocode', { query: ' Fylkingen, Stockholm ' }),
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ places: [PLACE] })
    // Trimmed by the validator, so the provider and the cache see one spelling
    // of a query however it was sent.
    expect(geocodePlaces).toHaveBeenCalledWith('Fylkingen, Stockholm')
  })

  // The endpoint spends a third-party quota, so the session is the gate: an
  // open one would let anyone spend it from this deployment's address.
  it('refuses a signed-out request without asking the provider', async () => {
    const response = await appWith(signedOut()).request(
      post('/v1/geocode', { query: 'Fylkingen' }),
    )

    expect(response.status).toBe(401)
    expect(geocodePlaces).not.toHaveBeenCalled()
  })

  it('answers 502 when the provider could not be reached', async () => {
    vi.mocked(geocodePlaces).mockRejectedValue(
      new GeocodeUnavailableError('the geocoder could not be reached'),
    )

    const response = await appWith(signedIn()).request(
      post('/v1/geocode', { query: 'Fylkingen' }),
    )

    expect(response.status).toBe(502)
    expect(await response.json()).toMatchObject({ code: 'upstream_failure' })
  })

  // Our own gate holding the provider's ceiling, which a client can act on:
  // the upstream is fine and the retry will pass, where a 502 invites an
  // immediate retry into the same gate.
  it('answers 429 with a Retry-After when the gate is holding', async () => {
    vi.mocked(geocodePlaces).mockRejectedValue(
      new GeocodeBusyError('the address lookup is busy, try again'),
    )

    const response = await appWith(signedIn()).request(
      post('/v1/geocode', { query: 'Fylkingen' }),
    )

    expect(response.status).toBe(429)
    expect(response.headers.get('retry-after')).toBe('1')
    expect(await response.json()).toMatchObject({ code: 'rate_limited' })
  })

  it('rejects a lookup with nothing to look up', async () => {
    const response = await appWith(signedIn()).request(
      post('/v1/geocode', { query: '   ' }),
    )

    expect(response.status).toBe(400)
  })
})

describe('refusals', () => {
  it('answers 401 with the sentence naming what signing in would allow', async () => {
    vi.mocked(submitSave).mockRejectedValue(
      new SignInRequiredError('Sign in to save events'),
    )

    const response = await appWith(signedOut()).request(
      post('/v1/saves', { did: 'did:plc:v', rkey: 'r', saved: true }),
    )

    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({
      code: 'unauthorized',
      detail: 'Sign in to save events',
    })
  })

  it('answers 404 for a subject the index does not know', async () => {
    vi.mocked(submitFollow).mockRejectedValue(
      new SubjectNotFoundError('Venue not found'),
    )

    const response = await appWith(signedIn()).request(
      post('/v1/follows', { did: 'did:plc:nobody', following: true }),
    )

    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ code: 'not_found' })
  })

  // The body parsed and the write is still refused, for what it says rather
  // than for who is asking — which is a 422 and not the 400 a schema failure
  // would get.
  it('answers 422 for an event the index will not carry', async () => {
    vi.mocked(createEvent).mockRejectedValue(
      new UnlistableEventError(
        'That start date is too far in the past to list',
      ),
    )

    const response = await appWith(signedIn()).request(
      post('/v1/events', {
        name: 'Drone night',
        startsAt: '2016-12-01T19:00:00.000Z',
      }),
    )

    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({
      code: 'unprocessable',
      detail: 'That start date is too far in the past to list',
    })
  })

  // Signing in again is no remedy — you claim a venue by being signed in *as*
  // that DID — so this is a 403 and not a 401.
  it('answers 403 for a claim on someone else’s venue', async () => {
    vi.mocked(submitVenueClaim).mockRejectedValue(
      new VenueNotOwnedError(
        'Only the venue account itself can claim this page',
      ),
    )

    const response = await appWith(signedIn()).request(
      post(`/v1/venues/${VIEWER_DID}/claim`, CLAIM),
    )

    expect(response.status).toBe(403)
  })

  it('rejects a body that does not match the schema', async () => {
    const response = await appWith(signedIn()).request(
      post('/v1/saves', { did: 'did:plc:v', rkey: 'r', saved: 'yes' }),
    )

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'validation_failed' })
    expect(submitSave).not.toHaveBeenCalled()
  })

  it('rejects a DID the store lookups must never see', async () => {
    const response = await appWith(signedIn()).request(
      get('/v1/accounts/not%20a%20did/activity'),
    )

    expect(response.status).toBe(400)
    expect(readAccountActivity).not.toHaveBeenCalled()
  })

  // The path names the venue and the body repeats it; picking one silently
  // would write the presence onto whichever the handler happened to prefer.
  it('rejects a claim whose body names a different venue than the path', async () => {
    const response = await appWith(signedIn()).request(
      post(`/v1/venues/${VIEWER_DID}/claim`, {
        ...CLAIM,
        did: 'did:plc:someone-else',
      }),
    )

    expect(response.status).toBe(400)
    expect(submitVenueClaim).not.toHaveBeenCalled()
  })
})

describe('inputs', () => {
  it('coerces the feed filters out of query strings', async () => {
    await appWith(signedIn()).request(
      get('/v1/feed/for-you/filtered?q=drone&lat=52.5&lng=13.4&tag=noise'),
    )

    expect(readForYouFiltered).toHaveBeenCalledWith(expect.any(Function), {
      q: 'drone',
      lat: 52.5,
      lng: 13.4,
      tag: ['noise'],
      location: undefined,
      mode: undefined,
      artist: undefined,
      radius: undefined,
      city: undefined,
    })
  })

  it('reads a repeated tag param as the several filters it is', async () => {
    await appWith(signedIn()).request(
      get('/v1/feed/for-you/filtered?tag=noise&tag=jazz'),
    )

    expect(readForYouFiltered).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ tag: ['noise', 'jazz'] }),
    )
  })

  // A junk cursor degrades to the first page rather than failing the read —
  // the same rule every other cursor in this app follows.
  it('treats a missing cursor as a first page rather than a bad request', async () => {
    const response = await appWith(signedIn()).request(
      get('/v1/feed/for-you/earlier'),
    )

    expect(response.status).toBe(200)
    expect(readForYouEarlier).toHaveBeenCalledWith(expect.any(Function), {})
  })

  it('passes a cursor through', async () => {
    await appWith(signedIn()).request(
      get('/v1/feed/for-you/earlier?cursor=v1%7C1%7C1%7C2%7Cat%3A%2F%2Fx'),
    )

    expect(readForYouEarlier).toHaveBeenCalledWith(expect.any(Function), {
      cursor: 'v1|1|1|2|at://x',
    })
  })

  it('takes the event ref for viewer state off the path', async () => {
    await appWith(signedIn()).request(
      get(`/v1/events/${VIEWER_DID}/3kabc/viewer-state`),
    )

    expect(readViewerEventState).toHaveBeenCalledWith(expect.any(Function), {
      did: VIEWER_DID,
      rkey: '3kabc',
    })
  })

  // The app-session gate, not the restored one: preferences are app-side state
  // and never touch the viewer's repo.
  it('hands the prefs write the app-session user', async () => {
    await appWith(signedIn()).request(
      post('/v1/onboarding/prefs', { region: null, interests: ['noise'] }),
    )

    expect(submitDiscoveryPrefs).toHaveBeenCalledWith(VIEWER_USER, {
      region: null,
      interests: ['noise'],
    })
  })

  it('answers 204 for a prefs write', async () => {
    const response = await appWith(signedIn()).request(
      post('/v1/onboarding/prefs', { region: null, interests: [] }),
    )

    expect(response.status).toBe(204)
  })

  it('returns the DIDs a follow pack actually followed', async () => {
    const response = await appWith(signedIn()).request(
      post('/v1/onboarding/follow-pack', { dids: ['did:plc:v'] }),
    )

    expect(await response.json()).toEqual({ followedDids: ['did:plc:v'] })
  })
})

describe('deleting an event', () => {
  it('answers 204 once the record and its row are gone', async () => {
    const response = await appWith(signedIn()).request(
      del(`/v1/events/${VIEWER_DID}/3kabc`),
    )

    expect(response.status).toBe(204)
    expect(deleteOwnEvent).toHaveBeenCalledWith(expect.any(Function), {
      did: VIEWER_DID,
      rkey: '3kabc',
    })
    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  it("answers 403 for another account's record", async () => {
    vi.mocked(deleteOwnEvent).mockRejectedValue(
      new EventNotOwnedError('That event belongs to another account'),
    )

    const response = await appWith(signedIn()).request(
      del('/v1/events/did:plc:someone-else/3kabc'),
    )

    expect(response.status).toBe(403)
  })

  it('answers 401 signed out', async () => {
    vi.mocked(deleteOwnEvent).mockRejectedValue(
      new SignInRequiredError('Sign in to delete an event'),
    )

    const response = await appWith(signedOut()).request(
      del(`/v1/events/${VIEWER_DID}/3kabc`),
    )

    expect(response.status).toBe(401)
  })

  // No `isDid` gate, unlike the read next door: that one spends two point
  // reads before it can refuse, where this one is refused by ownership — a DID
  // that is not the viewer's own never reaches a store lookup.
  it('refuses a junk DID as a record that is not the viewer’s', async () => {
    vi.mocked(deleteOwnEvent).mockRejectedValue(
      new EventNotOwnedError('That event belongs to another account'),
    )

    const response = await appWith(signedIn()).request(
      del('/v1/events/not%20a%20did/3kabc'),
    )

    expect(response.status).toBe(403)
  })
})

describe('the onboarding viewer half', () => {
  // Its own read beside the public catalog, which is CDN-cached: the follow
  // list and the saved picks are what cannot be shared across viewers.
  it("answers the viewer's follows and picks", async () => {
    vi.mocked(readOnboardingViewer).mockResolvedValue({
      signedIn: true,
      followedDids: ['did:plc:venue'],
      prefs: { region: null, interests: ['noise'] },
    })

    const response = await appWith(signedIn()).request(
      get('/v1/onboarding/viewer'),
    )

    expect(await response.json()).toEqual({
      signedIn: true,
      followedDids: ['did:plc:venue'],
      prefs: { region: null, interests: ['noise'] },
    })
  })

  it('hands the reader the request, so it can read the app session itself', async () => {
    await appWith(signedIn()).request(get('/v1/onboarding/viewer'))

    const [, request] = vi.mocked(readOnboardingViewer).mock.calls[0]
    expect(request.headers.get('cookie')).toBe('atoll_sid=sid')
  })
})

describe('the session store being down', () => {
  // Not the same as signed out, and the difference is the whole reason the
  // readers take the throwing reader: /v1/saved answers `degraded` for an
  // outage and an empty signed-out list for a visitor, and those render as
  // "we couldn't load your saved events" and "sign in" respectively.
  it('reaches the reader as a rejection rather than as null', async () => {
    await appWith(sessionDown()).request(get('/v1/saved'))

    const [getSession] = vi.mocked(readSaved).mock.calls[0]
    await expect(getSession()).rejects.toThrow('redis unreachable')
  })
})
