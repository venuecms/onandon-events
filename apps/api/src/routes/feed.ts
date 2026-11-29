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
import { RATE_LIMIT_PROBLEM, problem } from './viewer-route.ts'
import { contentOrigin } from './origin.ts'
import { PUBLIC } from '../security.ts'
import type { RouteHandler } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

// Public RSS feed of one account's For You feed, keyed by DID so a reader can
// poll it without cookies — the same bargain /api/calendar.ics makes, and safe
// for the same reason: both legs of this feed are public records in the
// viewer's own repo (community.lexicon.bookmarks.bookmark and
// events.atoll.graph.follow), so it exposes nothing that
// com.atproto.repo.listRecords does not already.
//
// Two of the page's three legs. The events the viewer's Bluesky friends are
// going to would need that graph walked against a third-party appview on every
// unattended poll, per subscriber, and no session is involved here to scope it
// — so the channel's description says what the feed covers rather than letting
// a reader assume the page.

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
    ...RATE_LIMIT_PROBLEM,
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
    // The route's own code, and no detail: this is a 5xx, and `toProblem`
    // withholds the message of every one it is given as an `ApiError`.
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
    // A partial read of either collection must fail the poll, the way it does
    // for the calendar: a reader keeps its last good copy on error, but a
    // truncated 200 would silently narrow the feed — and here it would also
    // drop whole venues, not just single events.
    if (bookmarks.failed || follows.failed) {
      throw new ApiError(502, 'upstream_partial', 'The PDS read was partial')
    }
    const savedUris = recordSubjects(bookmarks.records)
    // Follow subjects are venue DIDs rather than record references, and the
    // collection is ours alone — but it is still a record in someone else's
    // repo, so what the store is asked about is checked here.
    //
    // Deduped, because the collection genuinely holds duplicates: two devices
    // following the same venue at once each write a record (see
    // setVenueFollowed). The store reads through them, but the count is what
    // decides how deeply each venue is read, and a repo full of double follows
    // would otherwise cut that for no reason.
    const followedDids = [
      ...new Set(recordSubjects(follows.records).filter(isDid)),
    ]
    // Only the rows this feed can show, and only once the viewer's own records
    // are known: a reader polls this unattended, per subscriber.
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
    // The prose and the venue names together: neither depends on the other, and
    // both are per-item decoration on a read that has already walked two
    // collections.
    //
    // The names are the presence mirror's, one query for the publishers
    // actually on the feed — the same read the page makes for its verified
    // ticks, here for the line itself: a venue that names itself only in its
    // presence record has no name in the event payload at all. Failure is not
    // the feed's failure, so it degrades to "nobody claimed anything" and the
    // items name the room instead.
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
      // Canonical, not the request's own query string: a reader that
      // subscribed with a tracking parameter should still be told where the
      // feed lives. On the same origin as the links, not the request's own:
      // proxied, the request arrives at this service's hostname while the
      // address the reader polls — and keeps — is the front end's, which
      // rewrites or 308s this path here either way.
      selfUrl: `${origin}${requestUrl.pathname}?did=${encodeURIComponent(did)}`,
      nowMs: now,
    })

    return c.body(body, 200, {
      'content-type': 'application/rss+xml; charset=utf-8',
      // A feed this poll could only build part of is never pinned: items
      // without their prose, or without the venue that claimed them, would sit
      // in the CDN for five minutes and in every reader that collected them in
      // that window — and a reader keeps the first copy of an item it files.
      'cache-control':
        prose.ok && claimed.ok
          ? feedCacheControl(candidates.length, stored.length)
          : 'no-store',
    })
  }
}
