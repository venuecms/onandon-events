import { DEFAULT_APPVIEW } from '../events/backfill.ts'
import { parseAtUri } from '../events/parse.ts'
import { isObject } from '../utils.ts'
import { POST_COLLECTION } from './types.ts'
import type { FetchLike } from '../events/backfill.ts'
import type { VenuePost } from './types.ts'

// The venue page's identity-read deadline, not the backfill's 10s.
const NEWS_TIMEOUT_MS = 4000

const timedNewsFetch: FetchLike = (url) =>
  globalThis.fetch(url, { signal: AbortSignal.timeout(NEWS_TIMEOUT_MS) })

export const VENUE_NEWS_LIMIT = 10

// Wider than the rail: `posts_no_replies` still interleaves reposts, which
// parseAuthorFeed drops. One page only, inside the 4s budget.
const AUTHOR_FEED_PAGE = 30

/**
 * Null when the body isn't an author feed; junk items are skipped one by one.
 * Re-sorted by createdAt because the appview orders by indexedAt.
 */
export function parseAuthorFeed(
  body: unknown,
  did: string,
): VenuePost[] | null {
  if (!isObject(body) || !Array.isArray(body.feed)) return null
  const posts: VenuePost[] = []
  const seen = new Set<string>()
  for (const item of body.feed) {
    // `!= null`: `reason: null` is not a repost.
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

// Null is "could not read", [] is "posted nothing": the rail renders them differently.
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
