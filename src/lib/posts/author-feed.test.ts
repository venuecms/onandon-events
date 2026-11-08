import { describe, expect, it } from 'vitest'
import {
  VENUE_NEWS_LIMIT,
  fetchVenuePosts,
  parseAuthorFeed,
} from './author-feed'
import type { FetchLike } from '#/lib/events/backfill'

const DID = 'did:plc:venue'
const APPVIEW = 'https://appview.test'

// A well-formed getAuthorFeed item for DID's own original post. Typed wide
// open — the parser's input is appview JSON, and the tests exist to push
// junk through every field.
type LooseItem = {
  post: {
    uri: unknown
    author: Record<string, unknown>
    record: Record<string, unknown>
  }
  reason?: unknown
}

function item(n: number, overrides: Partial<LooseItem> = {}): LooseItem {
  return {
    post: {
      uri: `at://${DID}/app.bsky.feed.post/rkey${n}`,
      author: { did: DID },
      record: {
        $type: 'app.bsky.feed.post',
        text: `post ${n}`,
        createdAt: '2026-11-08T12:00:00.000Z',
      },
    },
    ...overrides,
  }
}

describe('parseAuthorFeed', () => {
  it('maps the venue’s own posts to the card fields, rkey off the uri', () => {
    expect(parseAuthorFeed({ feed: [item(1), item(2)] }, DID)).toEqual([
      {
        uri: `at://${DID}/app.bsky.feed.post/rkey1`,
        rkey: 'rkey1',
        text: 'post 1',
        createdAt: '2026-11-08T12:00:00.000Z',
      },
      {
        uri: `at://${DID}/app.bsky.feed.post/rkey2`,
        rkey: 'rkey2',
        text: 'post 2',
        createdAt: '2026-11-08T12:00:00.000Z',
      },
    ])
  })

  it('drops reposts, which getAuthorFeed has no server-side filter for', () => {
    // A repost item wraps someone else's post under a `reason`; the author
    // check is defence in depth for an appview that forgot the wrapper.
    const repost = {
      ...item(1),
      reason: { $type: 'app.bsky.feed.defs#reasonRepost' },
    }
    const foreign = item(2)
    foreign.post.author = { did: 'did:plc:other' }
    expect(parseAuthorFeed({ feed: [repost, foreign, item(3)] }, DID)).toEqual([
      expect.objectContaining({ rkey: 'rkey3' }),
    ])
  })

  it('drops replies, blank posts, unparseable timestamps, and junk items', () => {
    const reply = item(1)
    reply.post.record = { ...reply.post.record, reply: { parent: {} } }
    const blank = item(2)
    blank.post.record = { ...blank.post.record, text: '   ' }
    const untimed = item(3)
    untimed.post.record = { ...untimed.post.record, createdAt: 'soon' }
    const feed = [
      reply,
      blank,
      untimed,
      null,
      'junk',
      { post: null },
      { post: { uri: 42, author: { did: DID } } },
      item(4),
    ]
    expect(parseAuthorFeed({ feed }, DID)).toEqual([
      expect.objectContaining({ rkey: 'rkey4', text: 'post 4' }),
    ])
  })

  it('dedupes by uri and stops at the rail’s limit', () => {
    const feed = [
      item(1),
      item(1),
      ...Array.from({ length: VENUE_NEWS_LIMIT + 5 }, (_, i) => item(i + 2)),
    ]
    const posts = parseAuthorFeed({ feed }, DID)
    expect(posts).toHaveLength(VENUE_NEWS_LIMIT)
    expect(new Set(posts?.map((p) => p.uri)).size).toBe(VENUE_NEWS_LIMIT)
  })

  it('refuses a body that is not an author feed', () => {
    expect(parseAuthorFeed('nope', DID)).toBeNull()
    expect(parseAuthorFeed({ posts: [] }, DID)).toBeNull()
    expect(parseAuthorFeed({ feed: 'nope' }, DID)).toBeNull()
  })
})

describe('fetchVenuePosts', () => {
  it('reads one page of getAuthorFeed with the no-replies filter', async () => {
    const calls: string[] = []
    const fetchFn: FetchLike = async (url) => {
      calls.push(url)
      return {
        ok: true,
        status: 200,
        json: async () => ({ feed: [item(1)] }),
      }
    }
    const posts = await fetchVenuePosts(DID, fetchFn, APPVIEW)
    expect(posts).toEqual([expect.objectContaining({ rkey: 'rkey1' })])
    expect(calls).toEqual([
      `${APPVIEW}/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(DID)}&filter=posts_no_replies&limit=30`,
    ])
  })

  it('degrades to null on http errors, thrown fetches, and junk bodies', async () => {
    const notOk: FetchLike = async () => ({
      ok: false,
      status: 502,
      json: async () => ({}),
    })
    expect(await fetchVenuePosts(DID, notOk, APPVIEW)).toBeNull()

    const throwing: FetchLike = async () => {
      throw new Error('appview down')
    }
    expect(await fetchVenuePosts(DID, throwing, APPVIEW)).toBeNull()

    const junk: FetchLike = async () => ({
      ok: true,
      status: 200,
      json: async () => 'nope',
    })
    expect(await fetchVenuePosts(DID, junk, APPVIEW)).toBeNull()
  })

  it('an empty feed is an answer, not a failure', async () => {
    const empty: FetchLike = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ feed: [] }),
    })
    expect(await fetchVenuePosts(DID, empty, APPVIEW)).toEqual([])
  })
})
