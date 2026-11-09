import { composeFeed } from '#/lib/curation/feed'
import { upcomingEvents } from '#/lib/display'
import type { CardEvent } from '#/lib/events/types'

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
 * Then soonest first with the past dropped, through the app's own definition
 * of "upcoming": a feed of events that have already happened is not news, and
 * composeFeed's ascending order would otherwise spend the whole cap on the
 * history of a viewer who has been saving events for a year.
 *
 * Bucketed in UTC, which is what the pages render on the server too — a
 * calendar day either side of the line is as close as an unattended poll can
 * get to the subscriber's own zone.
 */
export function selectFeedEvents(
  stored: CardEvent[],
  savedUris: string[],
  followedDids: string[],
  nowMs: number,
  cap: number = FEED_ITEM_CAP,
): CardEvent[] {
  // No friend leg: see the route. The viewer's own public records are both of
  // the legs a poll can read.
  const items = composeFeed(stored, savedUris, followedDids, [], nowMs)
  return upcomingEvents(
    items.map((item) => item.event),
    new Date(nowMs),
    'UTC',
  ).slice(0, cap)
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
 * `requested` is how many of the viewer's own records the store was asked
 * about — a viewer who has saved nothing and follows nobody has an honestly
 * empty feed, and it is cacheable.
 */
export function feedCacheControl(requested: number, found: number): string {
  return requested > 0 && found === 0
    ? 'no-store'
    : 'public, max-age=300, s-maxage=300'
}
