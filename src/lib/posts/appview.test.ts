import { describe, expect, it, vi } from 'vitest'
import { fetchPostStats } from './appview'
import type { FetchLike } from '#/lib/events/backfill'

const URI_A = 'at://did:plc:a/app.bsky.feed.post/p1'
const URI_B = 'at://did:plc:b/app.bsky.feed.post/p2'

function jsonResponse(body: unknown, ok = true): Response {
  return {
    ok,
    json: async () => body,
  } as unknown as Response
}

describe('fetchPostStats', () => {
  it('maps counts and cid per uri', async () => {
    const fetchFn: FetchLike = vi.fn(async () =>
      jsonResponse({
        posts: [
          {
            uri: URI_A,
            cid: 'cid-a',
            likeCount: 3,
            repostCount: 1,
            replyCount: 0,
          },
        ],
      }),
    )
    const stats = await fetchPostStats([URI_A, URI_B], fetchFn)
    expect(stats.get(URI_A)).toEqual({
      cid: 'cid-a',
      likeCount: 3,
      repostCount: 1,
      replyCount: 0,
    })
    // A post the appview no longer serves simply has no stats.
    expect(stats.has(URI_B)).toBe(false)
  })

  it('requests nothing for an empty uri list', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ posts: [] }))
    await fetchPostStats([], fetchFn)
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('degrades a failing response to no stats', async () => {
    const fetchFn: FetchLike = vi.fn(async () => jsonResponse({}, false))
    expect((await fetchPostStats([URI_A], fetchFn)).size).toBe(0)
  })

  it('degrades a throwing fetch to no stats', async () => {
    const fetchFn: FetchLike = vi.fn(async () => {
      throw new Error('timeout')
    })
    expect((await fetchPostStats([URI_A], fetchFn)).size).toBe(0)
  })

  it('walks many batches through a bounded pool, not one burst', async () => {
    // Same reason as fetchActorProfiles' and fetchFollowedAmong's pool: an
    // unbounded Promise.all opens one socket per chunk against the public
    // appview at once.
    const uris = Array.from(
      { length: 120 },
      (_, i) => `at://did:plc:a${i}/app.bsky.feed.post/p1`,
    )
    let inFlight = 0
    let peak = 0
    let batches = 0
    const fetchFn: FetchLike = async (url) => {
      batches += 1
      inFlight += 1
      peak = Math.max(peak, inFlight)
      await Promise.resolve()
      inFlight -= 1
      const asked = new URL(url).searchParams.getAll('uris')
      return jsonResponse({
        posts: asked.map((uri) => ({ uri, cid: 'c1', likeCount: 1 })),
      })
    }
    const out = await fetchPostStats(uris, fetchFn)
    // 120 uris at 25 per request, every one counted.
    expect(batches).toBe(5)
    expect(out.size).toBe(120)
    expect(peak).toBeLessThanOrEqual(4)
  })

  it('drops malformed counts instead of rendering them', async () => {
    const fetchFn: FetchLike = vi.fn(async () =>
      jsonResponse({
        posts: [{ uri: URI_A, likeCount: -2, repostCount: 'many' }],
      }),
    )
    expect((await fetchPostStats([URI_A], fetchFn)).get(URI_A)).toEqual({})
  })
})
