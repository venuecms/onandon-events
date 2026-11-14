import { describe, expect, it } from 'vitest'
import {
  VENUE_NEWS_LIMIT,
  fetchVenuePosts,
  parseAuthorFeed,
} from './author-feed.ts'
import type { FetchLike } from '../events/backfill.ts'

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
        createdAt: `2026-11-08T11:00:${String(n % 60).padStart(2, '0')}.000Z`,
      },
    },
    ...overrides,
  }
}

describe('parseAuthorFeed', () => {
  it('maps the venue’s own posts to the card fields', () => {
    expect(parseAuthorFeed({ feed: [item(2), item(1)] }, DID)).toEqual([
      {
        uri: `at://${DID}/app.bsky.feed.post/rkey2`,
        text: 'post 2',
        createdAt: '2026-11-08T11:00:02.000Z',
      },
      {
        uri: `at://${DID}/app.bsky.feed.post/rkey1`,
        text: 'post 1',
        createdAt: '2026-11-08T11:00:01.000Z',
      },
    ])
  })

  it('orders by the createdAt the card prints, not by appview order', () => {
    // The appview sorts by its own indexedAt; a backdated or clock-skewed
    // post would otherwise sit at the top of a rail whose labels say it
    // belongs further down.
    const old = item(1)
    old.post.record = { ...old.post.record, createdAt: '2020-01-01T00:00:00Z' }
    const posts = parseAuthorFeed({ feed: [old, item(2)] }, DID)
    expect(posts?.map((p) => p.text)).toEqual(['post 2', 'post 1'])
  })

  it('drops repost and pin wrappers, but not a null reason', () => {
    // A `reason` marks a repost (someone else's words) or a pin (an old
    // post hoisted out of order); `reason: null` is just a body spelling
    // "no wrapper" the long way.
    const repost = {
      ...item(1),
      reason: { $type: 'app.bsky.feed.defs#reasonRepost' },
    }
    const pinned = {
      ...item(2),
      reason: { $type: 'app.bsky.feed.defs#reasonPin' },
    }
    const nullReason = { ...item(3), reason: null }
    const foreign = item(4)
    foreign.post.author = { did: 'did:plc:other' }
    expect(
      parseAuthorFeed({ feed: [repost, pinned, nullReason, foreign] }, DID),
    ).toEqual([expect.objectContaining({ text: 'post 3' })])
  })

  it('refuses a uri outside the venue’s own post collection', () => {
    // The author check catches a repost the appview forgot to wrap; the
    // uri check catches a like or junk record dressed as a post — its
    // permalink would 404 on bsky.app.
    const like = item(1)
    like.post.uri = `at://${DID}/app.bsky.feed.like/rkey1`
    const foreignUri = item(2)
    foreignUri.post.uri = `at://did:plc:other/app.bsky.feed.post/rkey2`
    const junkUri = item(3)
    junkUri.post.uri = 'https://not-an-at-uri'
    expect(
      parseAuthorFeed({ feed: [like, foreignUri, junkUri, item(4)] }, DID),
    ).toEqual([expect.objectContaining({ text: 'post 4' })])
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
      expect.objectContaining({ text: 'post 4' }),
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
    expect(posts).toEqual([expect.objectContaining({ text: 'post 1' })])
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
