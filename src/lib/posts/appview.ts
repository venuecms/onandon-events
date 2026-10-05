import '@tanstack/react-start/server-only'
import { DEFAULT_APPVIEW } from '#/lib/events/backfill'
import { isObject } from '#/lib/utils'
import type { FetchLike } from '#/lib/events/backfill'

// Live social numbers for a quoting post, straight from the public appview.
// The cid rides along because the like/repost writes need a strongRef to
// the post, and getPosts already carries it — no extra getRecord round
// trip at click time.
export type PostStats = {
  cid?: string
  likeCount?: number
  repostCount?: number
  replyCount?: number
}

// Same deadline rationale as the profile fetches: this sits on the feed's
// critical path, where a slow appview must cost at most 4s.
const POSTS_TIMEOUT_MS = 4000

const timedPostsFetch: FetchLike = (url) =>
  globalThis.fetch(url, { signal: AbortSignal.timeout(POSTS_TIMEOUT_MS) })

// getPosts accepts at most this many uris per request.
const POSTS_BATCH_MAX = 25

function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : undefined
}

// Counts are decoration on the activity feed: a down or slow appview (or a
// post it no longer serves — deleted, or by a suspended account) degrades
// to "no stats" for the uris it covered, never an error. The feed item
// still renders; only the action row's numbers and like/repost go quiet.
export async function fetchPostStats(
  uris: string[],
  fetchFn: FetchLike = timedPostsFetch,
  appViewUrl: string = DEFAULT_APPVIEW,
): Promise<Map<string, PostStats>> {
  const out = new Map<string, PostStats>()
  const unique = [...new Set(uris)]
  const chunks: string[][] = []
  for (let i = 0; i < unique.length; i += POSTS_BATCH_MAX) {
    chunks.push(unique.slice(i, i + POSTS_BATCH_MAX))
  }
  await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const query = chunk
          .map((uri) => `uris=${encodeURIComponent(uri)}`)
          .join('&')
        const res = await fetchFn(
          `${appViewUrl}/xrpc/app.bsky.feed.getPosts?${query}`,
        )
        if (!res.ok) return
        const body: unknown = await res.json()
        if (!isObject(body) || !Array.isArray(body.posts)) return
        const posts: unknown[] = body.posts
        for (const raw of posts) {
          if (!isObject(raw) || typeof raw.uri !== 'string') continue
          const stats: PostStats = {}
          if (typeof raw.cid === 'string' && raw.cid) stats.cid = raw.cid
          for (const k of ['likeCount', 'repostCount', 'replyCount'] as const) {
            const v = count(raw[k])
            if (v !== undefined) stats[k] = v
          }
          out.set(raw.uri, stats)
        }
      } catch {
        // This chunk's posts stay uncounted; the caller degrades per item.
      }
    }),
  )
  return out
}
