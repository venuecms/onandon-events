import { PGlite } from '@electric-sql/pglite'
import { beforeEach, describe, expect, it } from 'vitest'
import { clearDbSeam, installDbSeam, pgliteDb } from '#/test/pglite'
import type { FetchLike } from './backfill'
import {
  discoverRepos,
  discoverReposIfDue,
  listReposByCollection,
} from './discovery'
import { getKnownRepos } from './store'
import { VENUE_PROFILE_COLLECTION } from '#/lib/venues/types'

const RELAY = 'https://relay.test'
const COLLECTION = 'community.lexicon.calendar.event'

function jsonRes(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body }
}

// Serve listReposByCollection pages keyed by cursor ('' for the first page).
function makeRelayFetch(
  pages: Record<string, { repos: Array<{ did: string }>; cursor?: string }>,
): { fetchFn: FetchLike; calls: string[] } {
  const calls: string[] = []
  const fetchFn: FetchLike = async (url) => {
    calls.push(url)
    if (!url.includes('com.atproto.sync.listReposByCollection')) {
      return jsonRes({}, false, 404)
    }
    const cursor = new URL(url).searchParams.get('cursor') ?? ''
    return Object.hasOwn(pages, cursor)
      ? jsonRes(pages[cursor])
      : jsonRes({ repos: [] })
  }
  return { fetchFn, calls }
}

beforeEach(() => {
  delete (globalThis as Record<string, unknown>)[
    '__venue_events_memory_store__'
  ]
})

describe('listReposByCollection', () => {
  it('collects DIDs across cursor pages', async () => {
    const { fetchFn, calls } = makeRelayFetch({
      '': { repos: [{ did: 'did:plc:a' }, { did: 'did:plc:b' }], cursor: 'c1' },
      c1: { repos: [{ did: 'did:plc:c' }] },
    })
    const { dids, failed } = await listReposByCollection(
      COLLECTION,
      fetchFn,
      RELAY,
    )
    expect(dids).toEqual(['did:plc:a', 'did:plc:b', 'did:plc:c'])
    expect(failed).toBe(false)
    expect(calls).toHaveLength(2)
    expect(calls[0]).toContain(`collection=${encodeURIComponent(COLLECTION)}`)
  })

  it('stops at maxPages and flags the truncation as failed', async () => {
    // cursor 'x' serves a page whose cursor is again 'x': an endless walk
    // that only the page cap can terminate. Exiting via the cap with a live
    // cursor means repos past it were never enumerated, so the walk must not
    // read as complete.
    const { fetchFn, calls } = makeRelayFetch({
      '': { repos: [{ did: 'did:plc:a' }], cursor: 'x' },
      x: { repos: [{ did: 'did:plc:a' }], cursor: 'x' },
    })
    const { dids, failed } = await listReposByCollection(
      COLLECTION,
      fetchFn,
      RELAY,
      { maxPages: 3 },
    )
    expect(dids).toHaveLength(3)
    expect(calls).toHaveLength(3)
    expect(failed).toBe(true)
  })

  it('flags a non-ok response as failed', async () => {
    const fetchFn: FetchLike = async () => jsonRes({}, false, 500)
    const { dids, failed } = await listReposByCollection(
      COLLECTION,
      fetchFn,
      RELAY,
    )
    expect(dids).toEqual([])
    expect(failed).toBe(true)
  })

  it('flags malformed bodies and network errors as failed', async () => {
    const bad: FetchLike = async () => jsonRes('nope')
    expect((await listReposByCollection(COLLECTION, bad, RELAY)).failed).toBe(
      true,
    )
    const throwing: FetchLike = async () => {
      throw new Error('offline')
    }
    const result = await listReposByCollection(COLLECTION, throwing, RELAY)
    expect(result.dids).toEqual([])
    expect(result.failed).toBe(true)
  })
})

describe('discoverRepos', () => {
  it('registers every discovered DID as a known repo', async () => {
    const { fetchFn } = makeRelayFetch({
      '': { repos: [{ did: 'did:plc:a' }, { did: 'did:plc:b' }] },
    })
    const { discovered, failed } = await discoverRepos({
      fetchFn,
      relayUrl: RELAY,
      collections: [COLLECTION],
    })
    expect(discovered).toBe(2)
    expect(failed).toBe(false)
    expect((await getKnownRepos()).sort()).toEqual(['did:plc:a', 'did:plc:b'])
  })

  it('sweeps the venue profile collection by default, so a presence-only venue is discovered (VEN-843)', async () => {
    // A venue that claimed its page while the app was down and has never
    // published an event is invisible to the event-collection walks; only
    // the presence collection can surface it for the backfill heal.
    const { fetchFn, calls } = makeRelayFetch({
      '': { repos: [{ did: 'did:plc:presence-only' }] },
    })
    const { discovered } = await discoverRepos({ fetchFn, relayUrl: RELAY })
    expect(discovered).toBe(1)
    expect(
      calls.some((u) =>
        u.includes(
          `collection=${encodeURIComponent(VENUE_PROFILE_COLLECTION)}`,
        ),
      ),
    ).toBe(true)
    expect(await getKnownRepos()).toEqual(['did:plc:presence-only'])
  })

  it('a failing presence leg does not fail the sweep — the relay may not index the NSID', async () => {
    // If the presence walk gated the cadence stamp, a relay that rejects the
    // app-private collection would collapse the discovery interval into
    // every page view.
    const { fetchFn } = makeRelayFetch({
      '': { repos: [{ did: 'did:plc:a' }] },
    })
    const failing: FetchLike = async (url) =>
      url.includes(encodeURIComponent(VENUE_PROFILE_COLLECTION))
        ? jsonRes({}, false, 400)
        : fetchFn(url)
    const { discovered, failed } = await discoverRepos({
      fetchFn: failing,
      relayUrl: RELAY,
    })
    expect(failed).toBe(false)
    expect(discovered).toBe(1)
  })

  it('dedupes across collections and registers in one batched write', async () => {
    const { fetchFn } = makeRelayFetch({
      '': { repos: [{ did: 'did:plc:a' }] },
    })
    const batches: string[][] = []
    const { discovered } = await discoverRepos({
      fetchFn,
      relayUrl: RELAY,
      collections: [COLLECTION, 'com.example.other'],
      addKnownReposFn: async (dids) => {
        batches.push(dids)
      },
    })
    expect(discovered).toBe(1)
    expect(batches).toEqual([['did:plc:a']])
  })

  it('reports failure when the relay is unreachable', async () => {
    const throwing: FetchLike = async () => {
      throw new Error('offline')
    }
    const { discovered, failed } = await discoverRepos({
      fetchFn: throwing,
      relayUrl: RELAY,
      collections: [COLLECTION],
    })
    expect(discovered).toBe(0)
    expect(failed).toBe(true)
  })

  it('reports failure when persisting the discovered DIDs fails', async () => {
    const { fetchFn } = makeRelayFetch({
      '': { repos: [{ did: 'did:plc:a' }] },
    })
    const { discovered, failed } = await discoverRepos({
      fetchFn,
      relayUrl: RELAY,
      collections: [COLLECTION],
      addKnownReposFn: async () => {
        throw new Error('redis down')
      },
    })
    // The relay walk succeeded, but nothing was stored: this sweep must not
    // count as successful or the DIDs would be dropped until the relay changes.
    expect(discovered).toBe(1)
    expect(failed).toBe(true)
  })
})

describe('discoverReposIfDue', () => {
  const NOW = 1_000_000_000

  function makeMeta(initial: Record<string, string> = {}) {
    const meta = { ...initial }
    return {
      meta,
      getMetaFn: async (field: string) => meta[field] ?? null,
      setMetaFn: async (field: string, value: string) => {
        meta[field] = value
      },
    }
  }

  it('sweeps and stamps when no previous sweep is recorded', async () => {
    const { fetchFn, calls } = makeRelayFetch({
      '': { repos: [{ did: 'did:plc:a' }] },
    })
    const { meta, getMetaFn, setMetaFn } = makeMeta()
    await discoverReposIfDue({
      fetchFn,
      relayUrl: RELAY,
      collections: [COLLECTION],
      nowMs: NOW,
      intervalMs: 5_000,
      getMetaFn,
      setMetaFn,
    })
    expect(calls.length).toBeGreaterThan(0)
    expect(meta.lastDiscoveredAt).toBe(String(NOW))
    expect(await getKnownRepos()).toEqual(['did:plc:a'])
  })

  it('default stamp write lands in the store the default staleness read consults', async () => {
    // Regression: the stamp was written through the redis-only leg while the
    // read routed to Postgres, so under a database no run ever saw the
    // previous run's stamp and every trigger repeated the full relay walk.
    const lite = new PGlite()
    installDbSeam(pgliteDb(lite))
    try {
      const { fetchFn, calls } = makeRelayFetch({
        '': { repos: [{ did: 'did:plc:a' }] },
      })
      const opts = {
        fetchFn,
        relayUrl: RELAY,
        collections: [COLLECTION],
        intervalMs: 5_000,
      }
      await discoverReposIfDue({ ...opts, nowMs: NOW })
      const sweeps = calls.length
      expect(sweeps).toBeGreaterThan(0)
      await discoverReposIfDue({ ...opts, nowMs: NOW + 1_000 })
      expect(calls.length).toBe(sweeps)
    } finally {
      clearDbSeam()
      await lite.close()
    }
  })

  it('skips the relay entirely within the cadence interval', async () => {
    const { fetchFn, calls } = makeRelayFetch({
      '': { repos: [{ did: 'did:plc:a' }] },
    })
    const { getMetaFn, setMetaFn } = makeMeta({
      lastDiscoveredAt: String(NOW - 1_000),
    })
    await discoverReposIfDue({
      fetchFn,
      relayUrl: RELAY,
      collections: [COLLECTION],
      nowMs: NOW,
      intervalMs: 5_000,
      getMetaFn,
      setMetaFn,
    })
    expect(calls).toHaveLength(0)
  })

  it('does not stamp a failed sweep, so the next trigger retries', async () => {
    const throwing: FetchLike = async () => {
      throw new Error('offline')
    }
    const { meta, getMetaFn, setMetaFn } = makeMeta()
    await discoverReposIfDue({
      fetchFn: throwing,
      relayUrl: RELAY,
      collections: [COLLECTION],
      nowMs: NOW,
      intervalMs: 5_000,
      getMetaFn,
      setMetaFn,
    })
    expect(meta.lastDiscoveredAt).toBeUndefined()
  })

  it('does not stamp when the DIDs could not be persisted', async () => {
    const { fetchFn } = makeRelayFetch({
      '': { repos: [{ did: 'did:plc:a' }] },
    })
    const { meta, getMetaFn, setMetaFn } = makeMeta()
    await discoverReposIfDue({
      fetchFn,
      relayUrl: RELAY,
      collections: [COLLECTION],
      nowMs: NOW,
      intervalMs: 5_000,
      getMetaFn,
      setMetaFn,
      addKnownReposFn: async () => {
        throw new Error('redis down')
      },
    })
    expect(meta.lastDiscoveredAt).toBeUndefined()
  })
})

describe('listReposByCollection deadline', () => {
  it('ends the walk as partial once the deadline passes, without fetching', async () => {
    // Discovery is due on essentially every cron tick; without the deadline a
    // slow-but-alive relay could burn the whole function budget before the
    // repo sweep ever consulted its own.
    const calls: string[] = []
    const fetchFn: FetchLike = async (url) => {
      calls.push(url)
      return { ok: true, status: 200, json: async () => ({ repos: [] }) }
    }
    const { dids, failed } = await listReposByCollection(
      COLLECTION,
      fetchFn,
      RELAY,
      { deadlineMs: Date.now() - 1 },
    )
    expect(dids).toEqual([])
    expect(failed).toBe(true)
    expect(calls).toEqual([])
  })
})
