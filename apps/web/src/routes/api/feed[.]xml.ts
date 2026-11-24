import { createFileRoute } from '@tanstack/react-router'
import { recordSubjects, savedCandidateUris } from '#/lib/curation/feed'
import { BOOKMARK_COLLECTION, FOLLOW_COLLECTION } from '#/lib/curation/types'
import {
  listAllRecords,
  resolvePds,
  timedFetch,
} from '@onandon-events/core/events/backfill'
import { ensureFresh } from '@onandon-events/core/events/jetstream'
import { dedupeByUri } from '#/lib/events/page'
import {
  loadCardEventsByDids,
  loadCardEventsByUris,
  loadEventsByUris,
} from '@onandon-events/core/events/store'
import { buildFeed } from '@onandon-events/core/feed/rss'
import {
  attachProse,
  feedCacheControl,
  selectFeedEvents,
  venueEventLimit,
} from '@onandon-events/core/feed/select'
import { isDid } from '#/lib/url'
import { claimedVenueNames } from '@onandon-events/core/venues/presence'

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
export const Route = createFileRoute('/api/feed.xml')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url)
        const did = url.searchParams.get('did')?.trim() ?? ''
        if (!isDid(did)) {
          return Response.json({ error: 'invalid did' }, { status: 400 })
        }
        const pds = await resolvePds(did, timedFetch)
        if (!pds) {
          return Response.json({ error: 'unknown did' }, { status: 404 })
        }
        const [bookmarks, follows] = await Promise.all([
          listAllRecords(pds, did, BOOKMARK_COLLECTION, timedFetch),
          listAllRecords(pds, did, FOLLOW_COLLECTION, timedFetch),
        ])
        // A partial read of either collection must fail the poll, the way it
        // does for the calendar: a reader keeps its last good copy on error,
        // but a truncated 200 would silently narrow the feed — and here it
        // would also drop whole venues, not just single events.
        if (bookmarks.failed || follows.failed) {
          return Response.json({ error: 'pds unavailable' }, { status: 502 })
        }
        const savedUris = recordSubjects(bookmarks.records)
        // Follow subjects are venue DIDs rather than record references, and
        // the collection is ours alone — but it is still a record in someone
        // else's repo, so what the store is asked about is checked here.
        //
        // Deduped, because the collection genuinely holds duplicates: two
        // devices following the same venue at once each write a record (see
        // setVenueFollowed). The store reads through them, but the count is
        // what decides how deeply each venue is read, and a repo full of
        // double follows would otherwise cut that for no reason.
        const followedDids = [
          ...new Set(recordSubjects(follows.records).filter(isDid)),
        ]
        // Only the rows this feed can show, and only once the viewer's own
        // records are known: a reader polls this unattended, per subscriber.
        await ensureFresh()
        const candidates = savedCandidateUris(savedUris)
        const now = Date.now()
        const [saved, published] = await Promise.all([
          candidates.length ? loadCardEventsByUris(candidates) : [],
          followedDids.length
            ? loadCardEventsByDids(
                followedDids,
                venueEventLimit(followedDids.length),
                now,
              )
            : [],
        ])
        const stored = dedupeByUri([...saved, ...published])
        const events = selectFeedEvents(stored, savedUris, followedDids, now)
        // The prose and the venue names together: neither depends on the
        // other, and both are per-item decoration on a read that has already
        // walked two collections.
        //
        // The names are the presence mirror's, one query for the publishers
        // actually on the feed — the same read the page makes for its
        // verified ticks, here for the line itself: a venue that names itself
        // only in its presence record has no name in the event payload at
        // all. Failure is not the feed's failure, so it degrades to "nobody
        // claimed anything" and the items name the room instead.
        const [prose, claimed] = await Promise.all([
          attachProse(events, loadEventsByUris),
          claimedVenueNames(events.map((event) => event.did)).then(
            (names) => ({ names, ok: true }),
            () => ({ names: new Map<string, string | null>(), ok: false }),
          ),
        ])
        const body = buildFeed(prose.items, {
          origin: url.origin,
          claimedNames: claimed.names,
          // Canonical, not the request's own query string: a reader that
          // subscribed with a tracking parameter should still be told where
          // the feed lives.
          selfUrl: `${url.origin}${url.pathname}?did=${encodeURIComponent(did)}`,
          nowMs: now,
        })
        return new Response(body, {
          headers: {
            'content-type': 'application/rss+xml; charset=utf-8',
            // A feed this poll could only build part of is never pinned:
            // items without their prose, or without the venue that claimed
            // them, would sit in the CDN for five minutes and in every reader
            // that collected them in that window — and a reader keeps the
            // first copy of an item it files.
            'cache-control':
              prose.ok && claimed.ok
                ? feedCacheControl(candidates.length, stored.length)
                : 'no-store',
          },
        })
      },
    },
  },
})
