import { composeFeed, unfinished } from '../curation/feed.ts'
import type { CardEvent, VenueEvent } from '../events/types.ts'
import type { RssEvent } from './rss.ts'

// What the RSS feed is of, and how long a reader may keep it — the two
// decisions /api/feed.xml makes that are not a store read, kept here where
// they can be asserted without a PDS.

// How many items the feed carries, and how many events it reads per followed
// venue. One number, because a viewer who follows a single venue must still
// be able to fill the feed from it: a smaller per-venue read would cap that
// subscriber below the feed's own size.
export const FEED_ITEM_CAP = 50

/**
 * The events in one viewer's RSS feed, in the order it prints them.
 *
 * composeFeed rather than the two reads concatenated, because it is the one
 * definition of what is in a viewer's feed — so the subscription and the For
 * You page cannot drift, and a bookmark that savedCandidateUris fanned out
 * across collection variants folds back into a single event. Its reasons are
 * for the page's badges and have nothing to render in a feed item.
 *
 * Then everything that has not finished, in composeFeed's own ascending
 * order: a feed of events that are over is not news, and that order would
 * otherwise spend the whole cap on the history of a viewer who has been
 * saving events for a year.
 *
 * Through `unfinished` rather than the pages' day bucketing, which reads the
 * start alone: an exhibition that runs to the end of the month buckets as
 * past on its second day, and dropping it from a subscription — rather than
 * filing it under "Earlier", where the page at least still shows it — would
 * be losing the event while it is actually on.
 *
 * That promise is as good as the candidates it is given, which for a
 * followed venue is its soonest events in the store's feed order — where a
 * run already open sorts behind everything upcoming. So a venue with more
 * upcoming events than the per-repo read can carry keeps its running show
 * out of this feed, exactly as it is below the fold on the page. Saved
 * events have no such window: they are read by uri.
 *
 * Those long runs do sort above tonight's show, because they started first,
 * and in the limit a viewer following enough galleries could fill the whole
 * cap with things already open. That is the right way round for a list of
 * what is on: they are on now, and tonight's show is in the viewer's feed on
 * the page either way. Re-ranking them by when they *end* would put a
 * month-long run below a year-out festival announcement, which is worse.
 */
export function selectFeedEvents(
  stored: CardEvent[],
  savedUris: string[],
  followedDids: string[],
  nowMs: number,
  cap: number = FEED_ITEM_CAP,
): CardEvent[] {
  // No friend leg of either kind (see FriendScope): the viewer's own public
  // records are all a poll can read without walking a third-party appview on
  // every subscriber's refresh.
  const items = composeFeed(stored, savedUris, followedDids, {}, nowMs)
  return items
    .map((item) => item.event)
    .filter((event) => unfinished(event, nowMs))
    .slice(0, cap)
}

/**
 * How long this answer may be kept, which is a question about the store
 * rather than about the viewer.
 *
 * s-maxage so the CDN answers repeat polls too, and the same cold-store
 * refusal the calendar export makes: a viewer whose records resolved to no
 * events at all may be looking at a store that has not warmed up, and pinning
 * that empty feed for five minutes would leave a subscriber with nothing to
 * read when it has.
 *
 * `requested` is how many *bookmarked* events the store was asked about, and
 * deliberately not the followed venues as well. A bookmark is a record of an
 * event that existed when it was saved, so bookmarks resolving to nothing is
 * a signal about the store; a followed venue with nothing coming up is an
 * ordinary steady state, and counting it here would hold every one of that
 * viewer's polls off the CDN forever.
 *
 * `found` is every event the store answered with, across both legs — the
 * suspicion is about the store, and a store that just returned a followed
 * venue's listings is plainly not cold. So the refusal needs both: bookmarks
 * that found nothing *and* a feed with nothing in it.
 */
export function feedCacheControl(requested: number, found: number): string {
  return requested > 0 && found === 0
    ? 'no-store'
    : 'public, max-age=300, s-maxage=300'
}

/**
 * The rows one unattended poll may read per followed venue.
 *
 * FEED_ITEM_CAP each while the list is short, which is what the For You page
 * reads and enough for a viewer who follows one venue to fill the feed from
 * it alone. Past that the *product* is what matters: the feed route takes no
 * cookie, so anyone can ask for anybody's feed as often as a junk query
 * parameter defeats the CDN, and a repo holding the follow walk's full five
 * thousand records would otherwise fan out to a quarter of a million card
 * rows per request. Beyond fifty venues each is read less deeply instead —
 * a venue's furthest-out events can then be missing from the feed, which is
 * the same thing the per-venue cap already does on the page, and never a
 * venue missing altogether.
 */
export function venueEventLimit(followed: number): number {
  const VENUE_ROW_BUDGET = 50 * FEED_ITEM_CAP
  return Math.max(
    1,
    Math.min(FEED_ITEM_CAP, Math.floor(VENUE_ROW_BUDGET / followed)),
  )
}

/**
 * The items' own prose, which the cards the feed is composed from do not
 * carry. One point read of exactly the URIs that will be printed — the feed is
 * composed from card rows because that is what the followed-venue leg can be
 * read as, and an item with only a title is barely an item.
 *
 * Order is the caller's and misses fall back to the card: an event evicted
 * between the two reads still appears, with the date and venue line it already
 * has.
 *
 * A failed read is the same fallback for every item rather than a failed poll,
 * which is what `ok` is for: this is the heaviest query of the request — full
 * payloads, which is exactly what the card rows exist to avoid — so it is the
 * one most likely to time out on its own, and a feed of items without their
 * prose is worth more to a subscriber than a 500. The reads that decide
 * *which* items there are do fail the poll, deliberately, in the route.
 */
export async function attachProse(
  events: RssEvent[],
  loadByUris: (uris: string[]) => Promise<VenueEvent[]>,
): Promise<{ items: RssEvent[]; ok: boolean }> {
  if (events.length === 0) return { items: events, ok: true }
  const full = await loadByUris(events.map((event) => event.uri)).then(
    (rows) => ({ rows, ok: true }),
    () => ({ rows: [] as VenueEvent[], ok: false }),
  )
  const byUri = new Map(full.rows.map((event) => [event.uri, event]))
  return {
    items: events.map((event) => byUri.get(event.uri) ?? event),
    ok: full.ok,
  }
}
