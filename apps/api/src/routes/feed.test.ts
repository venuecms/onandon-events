import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.ts'
import { PROBLEM_CONTENT_TYPE } from '../errors.ts'
import {
  DID,
  PDS,
  VENUE_DID,
  cardEvent,
  eventUri,
  listRecordsPerCollection,
  listRecordsReturning,
  subjectRecords,
} from './subscriptions.fixtures.ts'
import type { FeedDeps } from './feed.ts'

const BOOKMARKS = 'community.lexicon.bookmarks.bookmark'
const FOLLOWS = 'events.atoll.graph.follow'

/** A walk that answers bookmarks and follows separately, as the PDS does. */
function records(
  bookmarks: string[] = [],
  follows: string[] = [],
  failed: { bookmarks?: boolean; follows?: boolean } = {},
) {
  return listRecordsPerCollection({
    [BOOKMARKS]: {
      records: subjectRecords(bookmarks),
      failed: failed.bookmarks,
    },
    [FOLLOWS]: { records: subjectRecords(follows), failed: failed.follows },
  })
}

function get(feed: Partial<FeedDeps> = {}, query = `?did=${DID}`) {
  return createApp({
    feed: {
      resolvePdsFn: async () => PDS,
      listRecordsFn: records(),
      ensureFreshFn: async () => {},
      loadCardsByUrisFn: async () => [],
      loadCardsByDidsFn: async () => [],
      loadEventsFn: async () => [],
      claimedNamesFn: async () => new Map(),
      ...feed,
    },
  }).request(`/api/feed.xml${query}`)
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('GET /api/feed.xml', () => {
  it('serves the saved and followed events as an RSS document', async () => {
    const response = await get({
      listRecordsFn: records([eventUri('r1')], [VENUE_DID]),
      loadCardsByUrisFn: async () => [cardEvent({ rkey: 'r1', name: 'Gig' })],
    })

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe(
      'application/rss+xml; charset=utf-8',
    )
    const body = await response.text()
    expect(body).toContain('<rss')
    expect(body).toContain('Gig')
  })

  it('rejects a did that is not one, without reaching the network', async () => {
    const resolvePdsFn = vi.fn()

    const response = await get({ resolvePdsFn }, '?did=not-a-did')

    expect(response.status).toBe(400)
    expect(response.headers.get('content-type')).toContain(PROBLEM_CONTENT_TYPE)
    expect(resolvePdsFn).not.toHaveBeenCalled()
  })

  it('answers 404 for a did no PDS can be resolved for', async () => {
    const response = await get({ resolvePdsFn: async () => null })

    expect(response.status).toBe(404)
  })

  // A truncated 200 would silently narrow the feed, and here it would drop
  // whole venues rather than single events.
  it('answers 502 when the bookmark walk was partial', async () => {
    const response = await get({
      listRecordsFn: records([eventUri('r1')], [], { bookmarks: true }),
    })

    expect(response.status).toBe(502)
    expect(await response.json()).toMatchObject({ code: 'upstream_partial' })
  })

  it('answers 502 when the follow walk was partial', async () => {
    const response = await get({
      listRecordsFn: records([], [VENUE_DID], { follows: true }),
    })

    expect(response.status).toBe(502)
  })

  it('reads both collections, which are the feed’s two legs', async () => {
    const listRecordsFn = vi.fn(records())

    await get({ listRecordsFn })

    const collections = listRecordsFn.mock.calls.map((call) => call[2])
    expect(collections).toEqual(expect.arrayContaining([BOOKMARKS, FOLLOWS]))
  })

  // Two devices following the same venue each write a record. The count is
  // what decides how deeply each venue is read, so a repo full of double
  // follows must not cut that for no reason.
  it('counts a venue followed twice once', async () => {
    const loadCardsByDidsFn = vi.fn<FeedDeps['loadCardsByDidsFn']>(
      async () => [],
    )

    await get({
      listRecordsFn: records([], [VENUE_DID, VENUE_DID]),
      loadCardsByDidsFn,
    })

    expect(loadCardsByDidsFn.mock.calls[0][0]).toEqual([VENUE_DID])
  })

  it('asks the store about nothing a follow subject only claimed to be', async () => {
    const loadCardsByDidsFn = vi.fn<FeedDeps['loadCardsByDidsFn']>(
      async () => [],
    )

    await get({
      listRecordsFn: records([], ['not-a-did', VENUE_DID]),
      loadCardsByDidsFn,
    })

    expect(loadCardsByDidsFn.mock.calls[0][0]).toEqual([VENUE_DID])
  })

  // Anyone can ask for anybody's feed as often as a junk query parameter
  // defeats the CDN, so the rows one poll may read are budgeted.
  it('reads a long follow list less deeply, rather than dropping venues', async () => {
    const loadCardsByDidsFn = vi.fn<FeedDeps['loadCardsByDidsFn']>(
      async () => [],
    )
    const follows = Array.from({ length: 200 }, (_, i) => `did:plc:venue${i}`)

    await get({ listRecordsFn: records([], follows), loadCardsByDidsFn })

    const [dids, limit] = loadCardsByDidsFn.mock.calls[0]
    expect(dids).toHaveLength(200)
    expect(limit).toBe(12)
  })

  it('reads a short follow list to the feed’s own depth', async () => {
    const loadCardsByDidsFn = vi.fn<FeedDeps['loadCardsByDidsFn']>(
      async () => [],
    )

    await get({ listRecordsFn: records([], [VENUE_DID]), loadCardsByDidsFn })

    expect(loadCardsByDidsFn.mock.calls[0][1]).toBe(50)
  })

  it('spares the store both reads for an account with no records at all', async () => {
    const loadCardsByUrisFn = vi.fn(async () => [])
    const loadCardsByDidsFn = vi.fn<FeedDeps['loadCardsByDidsFn']>(
      async () => [],
    )

    await get({ loadCardsByUrisFn, loadCardsByDidsFn })

    expect(loadCardsByUrisFn).not.toHaveBeenCalled()
    expect(loadCardsByDidsFn).not.toHaveBeenCalled()
  })

  it('refreshes the store before it reads the rows', async () => {
    const order: string[] = []

    await get({
      listRecordsFn: records([eventUri('r1')]),
      ensureFreshFn: async () => {
        order.push('fresh')
      },
      loadCardsByUrisFn: async () => {
        order.push('load')
        return []
      },
    })

    expect(order).toEqual(['fresh', 'load'])
  })

  it('lets the CDN answer repeat polls', async () => {
    const response = await get({
      listRecordsFn: records([eventUri('r1')]),
      loadCardsByUrisFn: async () => [cardEvent({ rkey: 'r1' })],
    })

    expect(response.headers.get('cache-control')).toBe(
      'public, max-age=300, s-maxage=300',
    )
  })

  it('refuses to pin a feed whose bookmarks all resolved to nothing', async () => {
    const response = await get({
      listRecordsFn: records([eventUri('r1')]),
      loadCardsByUrisFn: async () => [],
    })

    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  // Items without their prose would sit in the CDN, and in every reader that
  // collected them, for the whole window — a reader keeps the first copy it
  // files.
  it('refuses to pin a feed built without the items’ prose', async () => {
    const response = await get({
      listRecordsFn: records([eventUri('r1')]),
      loadCardsByUrisFn: async () => [cardEvent({ rkey: 'r1' })],
      loadEventsFn: async () => {
        throw new Error('statement timeout')
      },
    })

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  it('refuses to pin a feed built without the venues that claimed it', async () => {
    const response = await get({
      listRecordsFn: records([eventUri('r1')]),
      loadCardsByUrisFn: async () => [cardEvent({ rkey: 'r1' })],
      claimedNamesFn: async () => {
        throw new Error('redis down')
      },
    })

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  // A feed of items without prose is worth more to a subscriber than a 500;
  // the reads that decide *which* items there are do fail the poll.
  it('still serves the items when their prose could not be read', async () => {
    const response = await get({
      listRecordsFn: records([eventUri('r1')]),
      loadCardsByUrisFn: async () => [cardEvent({ rkey: 'r1', name: 'Gig' })],
      loadEventsFn: async () => {
        throw new Error('statement timeout')
      },
    })

    expect(await response.text()).toContain('Gig')
  })

  it('names a venue only its presence record names', async () => {
    const response = await get({
      listRecordsFn: records([eventUri('r1')]),
      loadCardsByUrisFn: async () => [cardEvent({ rkey: 'r1' })],
      claimedNamesFn: async () => new Map([[VENUE_DID, 'Inkonst']]),
    })

    expect(await response.text()).toContain('Inkonst')
  })

  it('points its item links at the front end, not at itself', async () => {
    vi.stubEnv('WEB_ORIGINS', 'https://onandon.example')

    const body = await (
      await get({
        listRecordsFn: records([eventUri('r1')]),
        loadCardsByUrisFn: async () => [cardEvent({ rkey: 'r1' })],
      })
    ).text()

    expect(body).toContain(`https://onandon.example/events/${VENUE_DID}/r1`)
  })

  /** Served at an API hostname of its own, which is the proxied arrangement. */
  async function servedAtApiHost(): Promise<string> {
    const response = await createApp({
      feed: {
        resolvePdsFn: async () => PDS,
        listRecordsFn: records(),
        ensureFreshFn: async () => {},
        loadCardsByUrisFn: async () => [],
        loadCardsByDidsFn: async () => [],
        loadEventsFn: async () => [],
        claimedNamesFn: async () => new Map(),
      },
    }).request(`https://api.onandon.example/api/feed.xml?did=${DID}`)
    return response.text()
  }

  // The self-link has to be an address the reader can poll, and a reader may
  // replace the one it has with it. That is the front end's: this path is
  // rewritten there to this service, or 308s here from it, so it resolves
  // either way — while this service's own hostname is the one the deploy doc
  // promises stays renameable because nothing publishes it.
  it('names itself at the origin a reader subscribes to', async () => {
    vi.stubEnv('WEB_ORIGINS', 'https://onandon.example')

    expect(await servedAtApiHost()).toContain(
      `https://onandon.example/api/feed.xml?did=${encodeURIComponent(DID)}`,
    )
  })

  // One deployment serving both, which is where this app came from: there is
  // no other origin to name and the request's own is the answer.
  it('names the request origin when nothing says where the front end is', async () => {
    vi.stubEnv('WEB_ORIGINS', '')
    vi.stubEnv('APP_URL', '')

    expect(await servedAtApiHost()).toContain(
      `https://api.onandon.example/api/feed.xml?did=${encodeURIComponent(DID)}`,
    )
  })

  // A reader that subscribed with a tracking parameter should still be told
  // where the feed lives.
  it('names itself canonically, not with the query it was asked with', async () => {
    const body = await (await get({}, `?did=${DID}&utm_source=reader`)).text()

    expect(body).not.toContain('utm_source')
  })

  it('still answers for a did with no records at all', async () => {
    const response = await get({ listRecordsFn: listRecordsReturning([]) })

    expect(response.status).toBe(200)
    expect(await response.text()).toContain('<rss')
  })
})
