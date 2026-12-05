import { createRoute, z } from '@hono/zod-openapi'
import {
  eventRefInputSchema,
  eventsPayloadSchema,
  eventsRequestInputSchema,
  facetOptionSchema,
  facetQueryInputSchema,
  facetRequestOf,
  isDid,
  venueEventSchema,
} from '@onandon/events-contracts'
import { cache } from '@onandon/events-core/cache'
import {
  admitFeedPage,
  sharesEmptyAnswer,
} from '@onandon/events-core/cache-admission'
import { loadFacetOptions } from '@onandon/events-core/events/facets'
import { ensureFresh } from '@onandon/events-core/events/jetstream'
import { lookupEvent } from '@onandon/events-core/events/lookup'
import { normalizePageRequest } from '@onandon/events-core/events/page'
import { countEvents, loadFeedPage } from '@onandon/events-core/events/store'
import { publicCache } from '../cache-policy.ts'
import { EVENT_EXAMPLE } from '../examples.ts'
import { problem } from './viewer-route.ts'
import { ApiError, notFound } from '../errors.ts'
import { PUBLIC } from '../security.ts'
import type { RouteHandler } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

export const eventsRoute = createRoute({
  method: 'get',
  path: '/v1/events',
  tags: ['events'],
  security: PUBLIC,
  summary: 'A page of the index feed',
  middleware: [publicCache()] as const,
  request: { query: eventsRequestInputSchema },
  responses: {
    200: {
      description:
        'One page. The summary fields ride on the first (cursor-less) page only',
      content: { 'application/json': { schema: eventsPayloadSchema } },
    },
    400: problem(400, 'The filters did not parse'),
  },
})

export const eventsHandler: RouteHandler<typeof eventsRoute, ApiEnv> = async (
  c,
) => {
  const {
    cursor: rawCursor,
    limit: rawLimit,
    ...filters
  } = c.req.valid('query')
  // One clock per scroll session, frozen into the cursor, so an event starting mid-session can't flip buckets between pages.
  const { cursor, limit, nowMs, resume } = normalizePageRequest({
    cursor: rawCursor,
    limit: rawLimit,
  })
  const admission = admitFeedPage(filters, limit, resume)
  const page = await cache({
    type: 'feedPage',
    params: admission.params,
    shared: admission.shared,
    keep: ({ total, events }) => total > 0 || events.length > 0,
    // An empty page is worth another instance's redis only where the filters
    // are a set we bound: a text filter that matched nothing is a key we
    // cannot tell from one a viewer typed, so it waits until it matches.
    share: ({ events }) => events.length > 0 || sharesEmptyAnswer(filters),
    fetch: async () => {
      await ensureFresh()
      return loadFeedPage(filters, { cursor, limit }, nowMs)
    },
  })
  await admission.issue(page.nextCursor)
  // An empty store may be seconds from ingestion, so only a populated one caches; an empty *result* against it is real.
  // `total` is 0 on cursor pages, so an empty one probes the count, and a failed probe must not reject the page.
  if (
    page.total > 0 ||
    page.events.length > 0 ||
    (cursor && (await countEvents().catch(() => 0)) > 0)
  ) {
    c.var.cachePublicly()
  }
  if (cursor) {
    return c.json(
      {
        events: page.events,
        nextCursor: page.nextCursor,
        matched: page.matched,
        matchedExact: page.matchedExact,
      },
      200,
    )
  }
  return c.json(
    {
      events: page.events,
      nextCursor: page.nextCursor,
      matched: page.matched,
      matchedExact: page.matchedExact,
      total: page.total,
      modes: page.modes,
    },
    200,
  )
}

export const facetsRoute = createRoute({
  method: 'get',
  path: '/v1/events/facets',
  tags: ['events'],
  security: PUBLIC,
  summary: 'Type-ahead options for a filter picker',
  middleware: [publicCache()] as const,
  request: { query: facetQueryInputSchema },
  responses: {
    200: {
      description: 'The matching options, most common first',
      content: {
        'application/json': { schema: z.array(facetOptionSchema) },
      },
    },
    400: problem(400, 'No such facet kind', {
      issues: [
        {
          path: 'facet',
          message:
            'Invalid option: expected one of "location"|"tag"|"artist"|"city"',
        },
      ],
    }),
  },
})

export const facetsHandler: RouteHandler<typeof facetsRoute, ApiEnv> = async (
  c,
) => {
  const options = await loadFacetOptions(facetRequestOf(c.req.valid('query')))
  // Empty may be a cold store, which the capped candidate set cannot tell apart; never pin dead pickers at the edge.
  if (options.length > 0) c.var.cachePublicly()
  return c.json(options, 200)
}

export const eventRoute = createRoute({
  method: 'get',
  path: '/v1/events/{did}/{rkey}',
  tags: ['events'],
  security: PUBLIC,
  summary: 'One event by the record it was published as',
  middleware: [publicCache()] as const,
  request: { params: eventRefInputSchema },
  responses: {
    200: {
      description: 'The event',
      content: {
        'application/json': {
          schema: venueEventSchema,
          example: EVENT_EXAMPLE,
        },
      },
    },
    400: problem(400, 'The path segment is not a DID', {
      issues: [{ path: 'did', message: 'an event DID is required' }],
    }),
    404: problem(404, 'No event at that DID and rkey has been indexed', {
      detail:
        'No indexed event at did:plc:examplevenue000000000000/3lbq2xk7mza2k',
    }),
  },
})

export const eventHandler: RouteHandler<typeof eventRoute, ApiEnv> = async (
  c,
) => {
  const { did, rkey } = c.req.valid('param')
  // A junk DID is refused before two point reads, as a validation failure like the venue routes'. A numeric
  // rkey is stringified instead: it still names the record meant.
  if (!isDid(did)) {
    throw new ApiError(
      400,
      'validation_failed',
      'The request did not match the schema for this route.',
      { issues: [{ path: 'did', message: 'an event DID is required' }] },
    )
  }
  const event = await cache({
    type: 'event',
    params: [did, rkey],
    fetch: () => lookupEvent(did, rkey),
  })
  if (!event) throw notFound(`No indexed event at ${did}/${rkey}`)
  c.var.cachePublicly()
  return c.json(event, 200)
}
