import { composeFeed, unfinished } from '../curation/feed.ts'
import type { CardEvent, VenueEvent } from '../events/types.ts'
import type { RssEvent } from './rss.ts'

// Also the per-venue read: a viewer following one venue must still be able to
// fill the feed from it.
export const FEED_ITEM_CAP = 50

/**
 * Through composeFeed so the feed and the For You page cannot drift, then
 * `unfinished` rather than day bucketing, which would drop a long run on its
 * second day.
 */
export function selectFeedEvents(
  stored: CardEvent[],
  savedUris: string[],
  followedDids: string[],
  nowMs: number,
  cap: number = FEED_ITEM_CAP,
): CardEvent[] {
  // No friend leg: a poll must not walk a third-party appview per refresh.
  const items = composeFeed(stored, savedUris, followedDids, {}, nowMs)
  return items
    .map((item) => item.event)
    .filter((event) => unfinished(event, nowMs))
    .slice(0, cap)
}

/**
 * no-store when bookmarks resolved to nothing and nothing was found: the store
 * may be cold. `requested` counts bookmarks only — a followed venue with nothing
 * upcoming is a steady state and would keep the feed off the CDN forever.
 */
export function feedCacheControl(requested: number, found: number): string {
  return requested > 0 && found === 0
    ? 'no-store'
    : 'public, max-age=300, s-maxage=300'
}

/**
 * Caps the product of venues × rows: the route takes no cookie, so anyone can
 * poll anybody's feed past the CDN with a junk query parameter.
 */
export function venueEventLimit(followed: number): number {
  const VENUE_ROW_BUDGET = 50 * FEED_ITEM_CAP
  return Math.max(
    1,
    Math.min(FEED_ITEM_CAP, Math.floor(VENUE_ROW_BUDGET / followed)),
  )
}

/**
 * Order is the caller's and misses fall back to the card. A failed read falls
 * back for every item (`ok: false`) rather than failing the poll.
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
