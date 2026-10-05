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

  it('drops malformed counts instead of rendering them', async () => {
    const fetchFn: FetchLike = vi.fn(async () =>
      jsonResponse({
        posts: [{ uri: URI_A, likeCount: -2, repostCount: 'many' }],
      }),
    )
    expect((await fetchPostStats([URI_A], fetchFn)).get(URI_A)).toEqual({})
  })
})
