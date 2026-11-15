import { createRoute, z } from '@hono/zod-openapi'
import {
  BOOKMARK_COLLECTION,
  FOLLOW_COLLECTION,
  isDid,
} from '@atoll/contracts/primitives'
import { savedCandidateUris } from '@atoll/core/curation/feed'
import {
  listAllRecords,
  resolvePds,
  timedFetch,
} from '@atoll/core/events/backfill'
import { ensureFresh } from '@atoll/core/events/jetstream'
import { dedupeByUri } from '@atoll/core/events/page'
import {
  loadCardEventsByDids,
  loadCardEventsByUris,
  loadEventsByUris,
} from '@atoll/core/events/store'
import { buildFeed } from '@atoll/core/feed/rss'
import {
  FEED_ITEM_CAP,
  feedCacheControl,
  selectFeedEvents,
} from '@atoll/core/feed/select'
import { claimedVenueNames } from '@atoll/core/venues/presence'
import { ApiError, notFound, problemSchema } from '../errors.ts'
import { contentOrigin } from './origin.ts'
import type { RssEvent } from '@atoll/core/feed/rss'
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
    400: {
      description: 'The `did` parameter is missing or is not a DID',
      content: { 'application/problem+json': { schema: problemSchema } },
    },
    404: {
      description: 'No PDS could be resolved for the DID',
      content: { 'application/problem+json': { schema: problemSchema } },
    },
    502: {
      description: "The account's PDS could only be read in part",
      content: { 'application/problem+json': { schema: problemSchema } },
    },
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

  // The items' own prose, which the cards the feed is composed from do not
  // carry. One point read of exactly the URIs that will be printed — the feed
  // is composed from card rows because that is what the followed-venue leg can
  // be read as, and an item with only a title is barely an item.
  //
  // Order is the caller's and misses fall back to the card: an event evicted
  // between the two reads still appears, with the date and venue line it
  // already has.
  //
  // A failed read is the same fallback for every item, not a failed poll. This
  // is the heaviest query of the request — full payloads, which is exactly what
  // the card rows exist to avoid — so it is the one most likely to time out on
  // its own, and a feed of items without their prose is worth more to a
  // subscriber than a 500. The reads that decide *which* items there are do
  // fail the poll, deliberately, below.
  async function withProse(
    events: RssEvent[],
  ): Promise<{ items: RssEvent[]; ok: boolean }> {
    if (events.length === 0) return { items: events, ok: true }
    const full = await loadEventsFn(events.map((event) => event.uri)).then(
      (rows) => ({ rows, ok: true }),
      () => ({ rows: [] as RssEvent[], ok: false }),
    )
    const byUri = new Map(full.rows.map((event) => [event.uri, event]))
    return {
      items: events.map((event) => byUri.get(event.uri) ?? event),
      ok: full.ok,
    }
  }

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
    const savedUris = subjects(bookmarks.records)
    // Follow subjects are venue DIDs rather than record references, and the
    // collection is ours alone — but it is still a record in someone else's
    // repo, so what the store is asked about is checked here.
    //
    // Deduped, because the collection genuinely holds duplicates: two devices
    // following the same venue at once each write a record (see
    // setVenueFollowed). The store reads through them, but the count is what
    // decides how deeply each venue is read, and a repo full of double follows
    // would otherwise cut that for no reason.
    const followedDids = [...new Set(subjects(follows.records).filter(isDid))]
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
      withProse(events),
      claimedNamesFn(events.map((event) => event.did)).then(
        (names) => ({ names, ok: true }),
        () => ({ names: new Map<string, string | null>(), ok: false }),
      ),
    ])
    const requestUrl = new URL(c.req.url)
    const body = buildFeed(prose.items, {
      origin: contentOrigin(c.req.url),
      claimedNames: claimed.names,
      // Canonical, not the request's own query string: a reader that
      // subscribed with a tracking parameter should still be told where the
      // feed lives. The request's origin rather than the front end's, because
      // this one names the document itself.
      selfUrl: `${requestUrl.origin}${requestUrl.pathname}?did=${encodeURIComponent(did)}`,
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

// The rows one unattended poll may read per followed venue.
//
// FEED_ITEM_CAP each while the list is short, which is what the For You page
// reads and enough for a viewer who follows one venue to fill the feed from
// it alone. Past that the *product* is what matters: this route takes no
// cookie, so anyone can ask for anybody's feed as often as a junk query
// parameter defeats the CDN, and a repo holding the follow walk's full five
// thousand records would otherwise fan out to a quarter of a million card
// rows per request. Beyond fifty venues each is read less deeply instead —
// a venue's furthest-out events can then be missing from the feed, which is
// the same thing the per-venue cap already does on the page, and never a
// venue missing altogether.
function venueEventLimit(followed: number): number {
  const VENUE_ROW_BUDGET = 50 * FEED_ITEM_CAP
  return Math.max(
    1,
    Math.min(FEED_ITEM_CAP, Math.floor(VENUE_ROW_BUDGET / followed)),
  )
}

function subjects(
  records: Array<{ value: Record<string, unknown> }>,
): string[] {
  return records.flatMap((rec) =>
    typeof rec.value.subject === 'string' ? [rec.value.subject] : [],
  )
}
