import { createRoute } from '@hono/zod-openapi'
import {
  pageRequestInputSchema,
  venueEventsPayloadSchema,
  venueLabelPayloadSchema,
  venueNewsPayloadSchema,
  venueProfilePayloadSchema,
  venueRefInputSchema,
} from '@onandon/events-contracts'
import { cache } from '@onandon/events-core/cache'
import { getVenueEventsPage } from '@onandon/events-core/events/jetstream'
import { normalizePageRequest } from '@onandon/events-core/events/page'
import { fetchVenuePosts } from '@onandon/events-core/posts/author-feed'
import { fetchActorProfile } from '@onandon/events-core/venues/appview'
import {
  loadVenueLabel,
  venueEventIdentities,
} from '@onandon/events-core/venues/label'
import { loadVenueIdentity } from '@onandon/events-core/venues/presence'
import { publicCache } from '../cache-policy.ts'
import { VENUE_EXAMPLE } from '../examples.ts'
import { RATE_LIMIT_PROBLEM, problem } from './viewer-route.ts'
import { PUBLIC } from '../security.ts'
import type { EventVenueIdentity } from '@onandon/events-core/venues/label'
import type { RouteHandler } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

const BAD_DID = problem(400, 'The path segment is not a DID', {
  issues: [{ path: 'did', message: 'a venue DID is required' }],
})

export const venueProfileRoute = createRoute({
  method: 'get',
  path: '/v1/venues/{did}',
  tags: ['venues'],
  security: PUBLIC,
  summary: 'The public half of a venue page',
  middleware: [publicCache()] as const,
  request: { params: venueRefInputSchema },
  responses: {
    ...RATE_LIMIT_PROBLEM,
    200: {
      description:
        'The venue identity. `known: false` for a DID this index has never seen publish or claim',
      content: {
        'application/json': {
          schema: venueProfilePayloadSchema,
          example: VENUE_EXAMPLE,
        },
      },
    },
    400: BAD_DID,
  },
})

// The identity a venue's own events imply (name, site, address — VEN-1075),
// from URIs the caller already holds.
async function eventVenueIdentityOf(
  did: string,
  uris: string[],
): Promise<EventVenueIdentity> {
  const identities = await venueEventIdentities(new Map([[did, uris]]))
  return identities.get(did) ?? { name: null, site: null, address: null }
}

export const venueProfileHandler: RouteHandler<
  typeof venueProfileRoute,
  ApiEnv
> = async (c) => {
  const { did } = c.req.valid('param')
  // A venue page exists only for DIDs that published events we indexed or
  // claimed a presence here — the shared rule in presence.ts. Gating before
  // the appview call keeps this endpoint from being a profile-lookup proxy for
  // arbitrary DIDs.
  //
  // An unknown DID answers 200 rather than 404, and deliberately: "this index
  // has not seen you publish" is a fact about the index, not about the DID,
  // and the venue account itself reaches its own identity through the viewer
  // half with this same answer in hand.
  const identity = await loadVenueIdentity(did)
  const { presence, known } = identity
  if (!known) {
    return c.json(
      {
        did,
        known: false,
        profile: null,
        presence: null,
        eventVenueName: null,
        eventVenueSite: null,
        eventVenueAddress: null,
      },
      200,
    )
  }
  const [profile, implied] = await Promise.all([
    fetchActorProfile(did),
    eventVenueIdentityOf(did, identity.uris),
  ])
  // Only once something actually identifies the venue: an appview blip on an
  // unclaimed venue would otherwise pin a page titled by bare DID at the edge
  // for the whole window.
  if (profile || presence) c.var.cachePublicly()
  return c.json(
    {
      did,
      known: true,
      profile,
      presence,
      eventVenueName: implied.name,
      eventVenueSite: implied.site,
      eventVenueAddress: implied.address,
    },
    200,
  )
}

export const venueEventsRoute = createRoute({
  method: 'get',
  path: '/v1/venues/{did}/events',
  tags: ['venues'],
  security: PUBLIC,
  summary: "One page of a venue's events",
  middleware: [publicCache()] as const,
  // The DID is the path's, the page is the query's — `venueEventsRequest` is
  // the two halves joined, which only a caller holding both can satisfy.
  request: { params: venueRefInputSchema, query: pageRequestInputSchema },
  responses: {
    ...RATE_LIMIT_PROBLEM,
    200: {
      description: 'One page, in the index feed order and cursor',
      content: { 'application/json': { schema: venueEventsPayloadSchema } },
    },
    400: BAD_DID,
  },
})

export const venueEventsHandler: RouteHandler<
  typeof venueEventsRoute,
  ApiEnv
> = async (c) => {
  const { did } = c.req.valid('param')
  // One clock for the whole scroll session, read off the cursor — see the feed
  // route, whose ordering and cursor these pages share.
  const { resume, cursor, limit } = normalizePageRequest(c.req.valid('query'))
  const now = resume?.nowMs ?? Date.now()
  const page = await cache({
    type: 'venueEvents',
    params: [did, cursor, limit],
    remote: !cursor,
    keep: ({ events }) => events.length > 0,
    fetch: () => getVenueEventsPage(did, { cursor, limit }, now),
  })
  // Only a page that has events. Unlike the feed, "empty" here is a claim
  // about one DID, not about the store: a venue whose first event lands a
  // moment from now would otherwise be answered "no events" from the edge for
  // the whole window.
  if (page.events.length > 0) c.var.cachePublicly()
  return c.json(page, 200)
}

export const venueNewsRoute = createRoute({
  method: 'get',
  path: '/v1/venues/{did}/news',
  tags: ['venues'],
  security: PUBLIC,
  summary: "The venue account's own posts",
  middleware: [publicCache()] as const,
  request: { params: venueRefInputSchema },
  responses: {
    ...RATE_LIMIT_PROBLEM,
    200: {
      description:
        'The posts. `degraded` is a feed that could not be read, as opposed to an account that posted nothing',
      content: { 'application/json': { schema: venueNewsPayloadSchema } },
    },
    400: BAD_DID,
  },
})

export const venueNewsHandler: RouteHandler<
  typeof venueNewsRoute,
  ApiEnv
> = async (c) => {
  const { did } = c.req.valid('param')
  const posts = await cache({
    type: 'venueNews',
    params: [did],
    // An empty feed is not worth a cache window: no posts is a claim about one
    // DID a first post should not have to out-wait. A failed read (null) never
    // reaches this — the cache layer already refuses to keep a falsy answer.
    keep: (p) => p.length > 0,
    fetch: () => fetchVenuePosts(did),
  })
  // Degraded, not "no posts": the rail offers a retry on a feed it could not
  // read and an empty state on an account that posted nothing.
  if (posts === null) return c.json({ posts: [], degraded: true }, 200)
  if (posts.length > 0) c.var.cachePublicly()
  return c.json({ posts, degraded: false }, 200)
}

export const venueLabelRoute = createRoute({
  method: 'get',
  path: '/v1/venues/{did}/label',
  tags: ['venues'],
  security: PUBLIC,
  summary: 'How a venue is named',
  middleware: [publicCache()] as const,
  request: { params: venueRefInputSchema },
  responses: {
    ...RATE_LIMIT_PROBLEM,
    200: {
      description: 'The label, or null when nothing but the DID identifies it',
      content: { 'application/json': { schema: venueLabelPayloadSchema } },
    },
    400: BAD_DID,
  },
})

export const venueLabelHandler: RouteHandler<
  typeof venueLabelRoute,
  ApiEnv
> = async (c) => {
  const { did } = c.req.valid('param')
  const label = await loadVenueLabel(did)
  // The resolved identity of a repo changes rarely, so the edge can answer
  // repeats; an unresolved label stays dynamic.
  if (label) c.var.cachePublicly()
  return c.json({ label }, 200)
}
