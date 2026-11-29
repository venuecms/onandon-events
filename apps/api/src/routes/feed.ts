import { createRoute, z } from '@hono/zod-openapi'
import {
  BOOKMARK_COLLECTION,
  FOLLOW_COLLECTION,
  isDid,
} from '@onandon/events-contracts/primitives'
import {
  recordSubjects,
  savedCandidateUris,
} from '@onandon/events-core/curation/feed'
import {
  listAllRecords,
  resolvePds,
  timedFetch,
} from '@onandon/events-core/events/backfill'
import { ensureFresh } from '@onandon/events-core/events/jetstream'
import { dedupeByUri } from '@onandon/events-core/events/page'
import {
  loadCardEventsByDids,
  loadCardEventsByUris,
  loadEventsByUris,
} from '@onandon/events-core/events/store'
import { buildFeed } from '@onandon/events-core/feed/rss'
import {
  attachProse,
  feedCacheControl,
  selectFeedEvents,
  venueEventLimit,
} from '@onandon/events-core/feed/select'
import { claimedVenueNames } from '@onandon/events-core/venues/presence'
import { ApiError, notFound } from '../errors.ts'
import { problem } from './viewer-route.ts'
import { contentOrigin } from './origin.ts'
import { PUBLIC } from '../security.ts'
import type { RouteHandler } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

// Keyed by DID with no cookies, like /api/calendar.ics: both legs are public records in the viewer's repo. The
// friends leg is left out (it would walk a third-party appview per poll), so the channel description says what is covered.

export interface FeedDeps {
  resolvePdsFn: typeof resolvePds
  listRecordsFn: typeof listAllRecords
  ensureFreshFn: typeof ensureFresh
  loadCardsByUrisFn: typeof loadCardEventsByUris
  loadCardsByDidsFn: typeof loadCardEventsByDids
  loadEventsFn: typeof loadEventsByUris
  claimedNamesFn: typeof claimedVenueNames
}

const DEFAULT_DEPS: FeedDeps = {
  resolvePdsFn: resolvePds,
  listRecordsFn: listAllRecords,
  ensureFreshFn: ensureFresh,
  loadCardsByUrisFn: loadCardEventsByUris,
  loadCardsByDidsFn: loadCardEventsByDids,
  loadEventsFn: loadEventsByUris,
  claimedNamesFn: claimedVenueNames,
}

export const feedRoute = createRoute({
  method: 'get',
  path: '/api/feed.xml',
  tags: ['subscriptions'],
  security: PUBLIC,
  summary: "An account's For You feed as RSS",
  request: {
    query: z.object({
      did: z
        .string()
        .trim()
        .refine(isDid, 'a DID is required')
        .openapi({ example: 'did:plc:3kqj4w6yvqhrnqyvhxsutnrm' }),
    }),
  },
  responses: {
    200: {
      description: 'The feed, as an RSS 2.0 document',
      content: { 'application/rss+xml': { schema: z.string() } },
    },
    400: problem(400, 'The `did` parameter is missing or is not a DID', {
      issues: [{ path: 'did', message: 'a DID is required' }],
    }),
    404: problem(404, 'No PDS could be resolved for the DID', {
      detail: 'No PDS could be resolved for that DID',
    }),
    502: problem(502, "The account's PDS could only be read in part", {
      code: 'upstream_partial',
    }),
  },
})

export function feedHandler(
  deps: Partial<FeedDeps> = {},
): RouteHandler<typeof feedRoute, ApiEnv> {
  const {
    resolvePdsFn,
    listRecordsFn,
    ensureFreshFn,
    loadCardsByUrisFn,
    loadCardsByDidsFn,
    loadEventsFn,
    claimedNamesFn,
  } = { ...DEFAULT_DEPS, ...deps }

  return async (c) => {
    const { did } = c.req.valid('query')
    const pds = await resolvePdsFn(did, timedFetch)
    if (!pds) throw notFound('No PDS could be resolved for that DID')

    const [bookmarks, follows] = await Promise.all([
      listRecordsFn(pds, did, BOOKMARK_COLLECTION, timedFetch),
      listRecordsFn(pds, did, FOLLOW_COLLECTION, timedFetch),
    ])
    // Fail the poll on a partial read: a truncated 200 would silently drop whole venues.
    if (bookmarks.failed || follows.failed) {
      throw new ApiError(502, 'upstream_partial', 'The PDS read was partial')
    }
    const savedUris = recordSubjects(bookmarks.records)
    // Follow subjects come from someone else's repo, so they are checked here. Deduped: two devices can each write a
    // follow, and the count sets how deeply each venue is read.
    const followedDids = [
      ...new Set(recordSubjects(follows.records).filter(isDid)),
    ]
    await ensureFreshFn()
    const candidates = savedCandidateUris(savedUris)
    const now = Date.now()
    const [saved, published] = await Promise.all([
      candidates.length ? loadCardsByUrisFn(candidates) : [],
      followedDids.length
        ? loadCardsByDidsFn(
            followedDids,
            venueEventLimit(followedDids.length),
            now,
          )
        : [],
    ])
    const stored = dedupeByUri([...saved, ...published])
    const events = selectFeedEvents(stored, savedUris, followedDids, now)
    // Venue names come from the presence mirror, since a venue may name itself only there; failing that, items name the room.
    const [prose, claimed] = await Promise.all([
      attachProse(events, loadEventsFn),
      claimedNamesFn(events.map((event) => event.did)).then(
        (names) => ({ names, ok: true }),
        () => ({ names: new Map<string, string | null>(), ok: false }),
      ),
    ])
    const origin = contentOrigin(c.req.url)
    const requestUrl = new URL(c.req.url)
    const body = buildFeed(prose.items, {
      origin,
      claimedNames: claimed.names,
      // Canonical and on the front end's origin: the reader keeps this address, and the front end rewrites or 308s it here.
      selfUrl: `${origin}${requestUrl.pathname}?did=${encodeURIComponent(did)}`,
      nowMs: now,
    })

    return c.body(body, 200, {
      'content-type': 'application/rss+xml; charset=utf-8',
      // A partly built feed is never pinned: a reader keeps the first copy of an item it files.
      'cache-control':
        prose.ok && claimed.ok
          ? feedCacheControl(candidates.length, stored.length)
          : 'no-store',
    })
  }
}
