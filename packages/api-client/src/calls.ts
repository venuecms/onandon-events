import type { ApiClient } from './client.ts'

// Every client method with arguments that satisfy it. Shipped because apps/api's
// suite also reads it to assert each path is a registered route.

export interface ClientCall {
  readonly name: string
  readonly method: 'GET' | 'POST' | 'DELETE'
  readonly path: string
  /** The transport requires exactly 204: a 200 of HTML from a missing rewrite must not pass as success. */
  readonly noContent?: true
  readonly invoke: (client: ApiClient) => Promise<unknown>
}

const DID = 'did:plc:venue'
const RKEY = '3kabc'
const REF = { did: DID, rkey: RKEY }

export const CLIENT_CALLS: ReadonlyArray<ClientCall> = [
  {
    name: 'events.feed',
    method: 'GET',
    path: '/v1/events',
    invoke: (c) => c.events.feed({ q: 'drone', tag: ['noise'], limit: 24 }),
  },
  {
    name: 'events.facets',
    method: 'GET',
    path: '/v1/events/facets',
    invoke: (c) => c.events.facets({ facet: 'city', q: 'sto' }),
  },
  {
    name: 'events.get',
    method: 'GET',
    path: `/v1/events/${DID}/${RKEY}`,
    invoke: (c) => c.events.get(REF),
  },
  {
    name: 'events.create',
    method: 'POST',
    path: '/v1/events',
    invoke: (c) => c.events.create({ name: 'Drone night', tags: ['drone'] }),
  },
  {
    name: 'events.remove',
    method: 'DELETE',
    path: `/v1/events/${DID}/${RKEY}`,
    noContent: true,
    invoke: (c) => c.events.remove(REF),
  },
  {
    name: 'events.viewerState',
    method: 'GET',
    path: `/v1/events/${DID}/${RKEY}/viewer-state`,
    invoke: (c) => c.events.viewerState(REF),
  },
  {
    name: 'events.geocode',
    method: 'POST',
    path: '/v1/geocode',
    invoke: (c) => c.events.geocode({ query: 'Fylkingen, Stockholm' }),
  },
  {
    name: 'venues.profile',
    method: 'GET',
    path: `/v1/venues/${DID}`,
    invoke: (c) => c.venues.profile({ did: DID }),
  },
  {
    name: 'venues.events',
    method: 'GET',
    path: `/v1/venues/${DID}/events`,
    invoke: (c) => c.venues.events({ did: DID, limit: 12 }),
  },
  {
    name: 'venues.news',
    method: 'GET',
    path: `/v1/venues/${DID}/news`,
    invoke: (c) => c.venues.news({ did: DID }),
  },
  {
    name: 'venues.label',
    method: 'GET',
    path: `/v1/venues/${DID}/label`,
    invoke: (c) => c.venues.label({ did: DID }),
  },
  {
    name: 'venues.viewer',
    method: 'GET',
    path: `/v1/venues/${DID}/viewer`,
    invoke: (c) => c.venues.viewer({ did: DID }),
  },
  {
    name: 'venues.claim',
    method: 'POST',
    path: `/v1/venues/${DID}/claim`,
    invoke: (c) => c.venues.claim({ did: DID, name: 'Fylkingen' }),
  },
  {
    name: 'curation.save',
    method: 'POST',
    path: '/v1/saves',
    invoke: (c) => c.curation.save({ did: DID, rkey: RKEY, saved: true }),
  },
  {
    name: 'curation.follow',
    method: 'POST',
    path: '/v1/follows',
    invoke: (c) => c.curation.follow({ did: DID, following: true }),
  },
  {
    name: 'curation.saved',
    method: 'GET',
    path: '/v1/saved',
    invoke: (c) => c.curation.saved(),
  },
  {
    name: 'curation.forYou',
    method: 'GET',
    path: '/v1/feed/for-you',
    invoke: (c) => c.curation.forYou(),
  },
  {
    name: 'curation.earlier',
    method: 'GET',
    path: '/v1/feed/for-you/earlier',
    invoke: (c) => c.curation.earlier({ cursor: 'v1|1|1|2|at://x' }),
  },
  {
    name: 'curation.filtered',
    method: 'GET',
    path: '/v1/feed/for-you/filtered',
    invoke: (c) => c.curation.filtered({ q: 'drone' }),
  },
  {
    name: 'activity.viewer',
    method: 'GET',
    path: '/v1/activity',
    invoke: (c) => c.activity.viewer(),
  },
  {
    name: 'activity.account',
    method: 'GET',
    path: `/v1/accounts/${DID}/activity`,
    invoke: (c) => c.activity.account({ did: DID }),
  },
  {
    name: 'rsvp.submit',
    method: 'POST',
    path: '/v1/rsvps',
    invoke: (c) => c.rsvp.submit({ did: DID, rkey: RKEY, status: 'going' }),
  },
  {
    name: 'map.events',
    method: 'GET',
    path: '/v1/map/events',
    invoke: (c) => c.map.events({ lat: 59.33, lng: 18.07, radius: 25 }),
  },
  {
    name: 'map.followed',
    method: 'GET',
    path: '/v1/map/events/followed',
    invoke: (c) => c.map.followed({ city: 'Stockholm' }),
  },
  {
    name: 'onboarding.catalog',
    method: 'GET',
    path: '/v1/onboarding',
    invoke: (c) => c.onboarding.catalog(),
  },
  {
    name: 'onboarding.viewer',
    method: 'GET',
    path: '/v1/onboarding/viewer',
    invoke: (c) => c.onboarding.viewer(),
  },
  {
    name: 'onboarding.followSuggestions',
    method: 'GET',
    path: '/v1/onboarding/follow-suggestions',
    invoke: (c) => c.onboarding.followSuggestions({ lat: 59.33, lng: 18.07 }),
  },
  {
    name: 'onboarding.prefs',
    method: 'POST',
    path: '/v1/onboarding/prefs',
    noContent: true,
    invoke: (c) => c.onboarding.prefs({ region: null, interests: [] }),
  },
  {
    name: 'onboarding.followPack',
    method: 'POST',
    path: '/v1/onboarding/follow-pack',
    invoke: (c) => c.onboarding.followPack({ dids: [DID] }),
  },
  {
    name: 'auth.login',
    method: 'POST',
    path: '/v1/auth/login',
    invoke: (c) => c.auth.login({ handle: 'viewer.example' }),
  },
  {
    name: 'auth.logout',
    method: 'POST',
    path: '/v1/auth/logout',
    noContent: true,
    invoke: (c) => c.auth.logout(),
  },
  {
    name: 'auth.session',
    method: 'GET',
    path: '/v1/auth/session',
    invoke: (c) => c.auth.session(),
  },
  {
    name: 'auth.viewer',
    method: 'GET',
    path: '/v1/viewer',
    invoke: (c) => c.auth.viewer(),
  },
  {
    name: 'auth.locale',
    method: 'GET',
    path: '/v1/viewer/locale',
    invoke: (c) => c.auth.locale(),
  },
]

/** Client methods with no entry in `CLIENT_CALLS`, i.e. ones no suite calls. */
export function uncoveredMethods(client: ApiClient): Array<string> {
  const covered = new Set(CLIENT_CALLS.map((call) => call.name))
  const names: Array<string> = []
  for (const [group, methods] of Object.entries(client)) {
    for (const method of Object.keys(methods)) {
      const name = `${group}.${method}`
      if (!covered.has(name)) names.push(name)
    }
  }
  return names
}
