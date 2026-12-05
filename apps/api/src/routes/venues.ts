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
import { admitVenuePage } from '@onandon/events-core/cache-admission'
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
import { problem } from './viewer-route.ts'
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
  // Gated before the appview call so this is no profile-lookup proxy for arbitrary DIDs. An unknown DID is a 200,
  // not a 404: "not indexed" is a fact about the index, not the DID.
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
  // Only once something identifies the venue, or an appview blip pins a bare-DID page at the edge.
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
  request: { params: venueRefInputSchema, query: pageRequestInputSchema },
  responses: {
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
  // One clock per scroll session, read off the cursor, as on the feed.
  const { cursor, limit, nowMs, resume } = normalizePageRequest(
    c.req.valid('query'),
  )
  const admission = await admitVenuePage(did, limit, resume)
  const page = await cache({
    type: 'venueEvents',
    params: admission.params,
    shared: admission.shared,
    keep: ({ events }) => events.length > 0,
    fetch: () => getVenueEventsPage(did, { cursor, limit }, nowMs),
  })
  await admission.issue(page.nextCursor)
  // "Empty" is a claim about one DID whose first event may land any moment, so it stays dynamic.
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
    // A first post should not have to out-wait a cache window. A failed read (null) is never kept anyway.
    keep: (p) => p.length > 0,
    fetch: () => fetchVenuePosts(did),
  })
  // Degraded, not "no posts": the rail offers a retry rather than an empty state.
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
  if (label) c.var.cachePublicly()
  return c.json({ label }, 200)
}
