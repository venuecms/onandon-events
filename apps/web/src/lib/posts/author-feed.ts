import '@tanstack/react-start/server-only'
import { DEFAULT_APPVIEW } from '#/lib/events/backfill'
import { parseAtUri } from '#/lib/events/parse'
import { isObject } from '#/lib/utils'
import { POST_COLLECTION } from './types'
import type { FetchLike } from '#/lib/events/backfill'
import type { VenuePost } from './types'

// Same deadline as the venue page's identity read (see fetchActorProfile):
// this fetch serves a panel on the venue page, where a slow appview must
// cost at most 4s, not the backfill sweep's 10s budget.
const NEWS_TIMEOUT_MS = 4000

const timedNewsFetch: FetchLike = (url) =>
  globalThis.fetch(url, { signal: AbortSignal.timeout(NEWS_TIMEOUT_MS) })

// How many posts the News rail shows.
export const VENUE_NEWS_LIMIT = 10

// The appview page is wider than the rail because getAuthorFeed has no
// "originals only" filter: `posts_no_replies` still interleaves reposts,
// and the rail shows the venue's own words (parseAuthorFeed drops the
// rest). One page only — a repost-heavy account yields fewer than
// VENUE_NEWS_LIMIT posts, which is accepted rather than walking cursors
// inside the 4s budget above.
const AUTHOR_FEED_PAGE = 30

/**
 * The venue account's own posts out of a getAuthorFeed page, newest first
 * by the createdAt the card prints. Null when the body isn't an author
 * feed at all — the caller treats that like a failed fetch — while a
 * recognisable feed tolerates junk per item, so one malformed entry cannot
 * blank the rail.
 *
 * What a feed item has to be to survive: unwrapped (a `reason` marks a
 * repost or a pin — someone else's words, or an old post hoisted out of
 * order), the venue's own post in the post collection (parseAtUri on the
 * uri, backing up the author check), not a reply (the filter param already
 * asks, but it is the appview's promise, not a validated one), carrying
 * visible text (a media-only post renders as a blank card), and a
 * createdAt the card's timestamp can actually parse.
 *
 * Sorted here rather than trusted: the appview orders by its own indexedAt,
 * and a backdated or clock-skewed post would otherwise sit at the top of a
 * rail whose labels say it belongs further down.
 */
export function parseAuthorFeed(
  body: unknown,
  did: string,
): VenuePost[] | null {
  if (!isObject(body) || !Array.isArray(body.feed)) return null
  const posts: VenuePost[] = []
  const seen = new Set<string>()
  for (const item of body.feed) {
    // `!= null` rather than `!== undefined`: a body that spells "no
    // wrapper" as `reason: null` must not read as a repost.
    if (!isObject(item) || item.reason != null) continue
    const post = item.post
    if (!isObject(post)) continue
    const author = post.author
    if (!isObject(author) || author.did !== did) continue
    const uri = post.uri
    if (typeof uri !== 'string' || seen.has(uri)) continue
    const ref = parseAtUri(uri)
    if (!ref || ref.did !== did || ref.collection !== POST_COLLECTION) continue
    const record = post.record
    if (!isObject(record) || record.reply !== undefined) continue
    const text = typeof record.text === 'string' ? record.text.trim() : ''
    if (text === '') continue
    const createdAt =
      typeof record.createdAt === 'string' ? record.createdAt : ''
    if (Number.isNaN(Date.parse(createdAt))) continue
    seen.add(uri)
    posts.push({ uri, text, createdAt })
  }
  return posts
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, VENUE_NEWS_LIMIT)
}

// Null is "could not read", [] is "this account posted nothing" — the rail
// renders those differently (a retry hint versus an empty state), so the
// distinction must survive to the payload.
export async function fetchVenuePosts(
  did: string,
  fetchFn: FetchLike = timedNewsFetch,
  appViewUrl: string = DEFAULT_APPVIEW,
): Promise<VenuePost[] | null> {
  try {
    const res = await fetchFn(
      `${appViewUrl}/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(did)}&filter=posts_no_replies&limit=${AUTHOR_FEED_PAGE}`,
    )
    if (!res.ok) return null
    return parseAuthorFeed(await res.json(), did)
  } catch {
    return null
  }
}
