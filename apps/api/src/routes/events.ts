import { createRoute, z } from '@hono/zod-openapi'
import {
  eventRefInputSchema,
  eventsPayloadSchema,
  eventsRequestInputSchema,
  facetOptionSchema,
  facetRequestInputSchema,
  venueEventSchema,
} from '@atoll/contracts'
import { cache } from '@atoll/core/cache'
import { collectFacetOptions } from '@atoll/core/events/filter'
import { ensureFresh } from '@atoll/core/events/jetstream'
import { lookupEvent } from '@atoll/core/events/lookup'
import { normalizePageRequest } from '@atoll/core/events/page'
import {
  countEvents,
  facetCandidateEvents,
  loadFeedPage,
} from '@atoll/core/events/store'
import { publicCache } from '../cache-policy.ts'
import { notFound, problemSchema } from '../errors.ts'
import type { RouteHandler } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

const PROBLEM = { 'application/problem+json': { schema: problemSchema } }

export const eventsRoute = createRoute({
  method: 'get',
  path: '/v1/events',
  tags: ['events'],
  summary: 'A page of the index feed',
  middleware: [publicCache()] as const,
  request: { query: eventsRequestInputSchema },
  responses: {
    200: {
      description:
        'One page. The summary fields ride on the first (cursor-less) page only',
      content: { 'application/json': { schema: eventsPayloadSchema } },
    },
    400: { description: 'The filters did not parse', content: PROBLEM },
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
  const { resume, cursor, limit } = normalizePageRequest({
    cursor: rawCursor,
    limit: rawLimit,
  })
  // One clock for the whole scroll session: the first page pins Date.now()
  // into the cursor, and every later page sorts, buckets, and slices under
  // that same frozen clock. That keeps the page sequence mutually consistent
  // — an event whose start time passes mid-session can't flip buckets between
  // pages and duplicate or get skipped.
  const now = resume?.nowMs ?? Date.now()
  const page = await cache({
    type: 'feedPage',
    params: [filters, cursor, limit],
    // Only first pages reach redis. Later pages have a key per scroll position
    // and clock, so they stop at memory and the CDN. An empty answer may be a
    // cold store, for the reason below.
    remote: !cursor,
    keep: ({ total, events }) => total > 0 || events.length > 0,
    fetch: async () => {
      // Freshness is checked once, before the page: a cold store is one
      // ingestion may fill seconds from now.
      await ensureFresh()
      return loadFeedPage(filters, { cursor, limit }, now)
    },
  })
  // An empty store is not an answer worth keeping: on a fresh deploy ingestion
  // may be seconds away, and pinning "0 events" at the edge would outlast it
  // by the whole window. A merely empty *result* — filters that match nothing
  // against a populated store — is a real answer and caches.
  //
  // `total` only proves population on first pages: the summary count is
  // skipped on cursor pages (total 0 by construction), so a cursor page caches
  // on its own events and probes the count only when it is empty. The probe
  // only decides cacheability — its failure must not reject a page the store
  // already answered.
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

// Candidate events scanned per facet lookup. The scan cap bounds what one
// keystroke reads; the request's own limit bounds the response.
const FACET_SCAN_CAP = 1000

export const facetsRoute = createRoute({
  method: 'get',
  path: '/v1/events/facets',
  tags: ['events'],
  summary: 'Type-ahead options for a filter picker',
  middleware: [publicCache()] as const,
  request: { query: facetRequestInputSchema },
  responses: {
    200: {
      description: 'The matching options, most common first',
      content: {
        'application/json': { schema: z.array(facetOptionSchema) },
      },
    },
    400: { description: 'No such facet kind', content: PROBLEM },
  },
})

export const facetsHandler: RouteHandler<typeof facetsRoute, ApiEnv> = async (
  c,
) => {
  const { facet, q, limit } = c.req.valid('query')
  const options = await cache({
    type: 'facetOptions',
    params: [facet, q, limit],
    keep: (found) => found.length > 0,
    fetch: async () =>
      collectFacetOptions(
        await facetCandidateEvents(q, FACET_SCAN_CAP),
        facet,
        q,
        limit,
      ),
  })
  // No options means either a cold store or a query that matches nothing, and
  // this endpoint cannot tell them apart — the type-ahead's candidate set is
  // capped, so an empty result is not evidence the store is empty. Caching it
  // would pin dead filter pickers at the edge.
  if (options.length > 0) c.var.cachePublicly()
  return c.json(options, 200)
}

export const eventRoute = createRoute({
  method: 'get',
  path: '/v1/events/{did}/{rkey}',
  tags: ['events'],
  summary: 'One event by the record it was published as',
  middleware: [publicCache()] as const,
  request: { params: eventRefInputSchema },
  responses: {
    200: {
      description: 'The event',
      content: { 'application/json': { schema: venueEventSchema } },
    },
    404: {
      description: 'No event at that DID and rkey has been indexed',
      content: PROBLEM,
    },
  },
})

export const eventHandler: RouteHandler<typeof eventRoute, ApiEnv> = async (
  c,
) => {
  const { did, rkey } = c.req.valid('param')
  const event = await cache({
    type: 'event',
    params: [did, rkey],
    fetch: () => lookupEvent(did, rkey),
  })
  // The server fn answered a miss with `null` because its caller was a route
  // that renders a not-found page; over HTTP the same answer is a 404. It
  // stays dynamic either way: an event that lands moments later must not be
  // answered 404 from the edge for the rest of the window.
  if (!event) throw notFound(`No indexed event at ${did}/${rkey}`)
  c.var.cachePublicly()
  return c.json(event, 200)
}
