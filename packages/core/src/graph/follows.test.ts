import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cachedFollowedPublishers,
  loadFollowedPublishers,
  resetFollowsMemory,
} from './follows.ts'
import { RelationshipsBudgetError } from './appview.ts'
import type { CachedFollowed, FollowedPublisherDeps } from './follows.ts'

const VIEWER = 'did:plc:viewer'

// A fake of the cache's two halves plus the two reads behind them, so the
// read-through policy can be asserted without a redis or a Postgres.
function fakeCache(seed: Record<string, CachedFollowed> = {}) {
  const store = new Map<string, CachedFollowed>(Object.entries(seed))
  const asked: Array<{ viewer: string; publishers: string[] }> = []
  const writes: Array<{ did: string; value: CachedFollowed }> = []
  const ttls: Array<number | undefined> = []
  const publisherReads: number[] = []
  const deps = (
    followed: string[] | Error,
    publishers: string[] | Error = ['did:plc:a', 'did:plc:b'],
  ): FollowedPublisherDeps => ({
    loadPublishers: async () => {
      publisherReads.push(1)
      if (publishers instanceof Error) throw publishers
      return publishers
    },
    fetchFollowedAmong: async (viewerDid, dids) => {
      asked.push({ viewer: viewerDid, publishers: [...dids] })
      if (followed instanceof Error) throw followed
      return new Set(followed)
    },
    readCached: async (viewerDid) => store.get(viewerDid) ?? null,
    writeCached: async (viewerDid, value, ttlSeconds) => {
      writes.push({ did: viewerDid, value })
      ttls.push(ttlSeconds)
      store.set(viewerDid, value)
    },
  })
  return { deps, asked, writes, store, publisherReads, ttls }
}

describe('loadFollowedPublishers (VEN-1086)', () => {
  // The in-process layer outlives a single call by design, so each case gets a
  // clean one.
  beforeEach(resetFollowsMemory)

  it("asks the appview about the store's publishers, not about the viewer's follows", async () => {
    // The batch is bounded by our own catalogue, so it is the same size for a
    // viewer following five accounts and one following five thousand.
    const { deps, asked } = fakeCache()
    expect(await loadFollowedPublishers(VIEWER, deps(['did:plc:a']))).toEqual([
      'did:plc:a',
    ])
    expect(asked).toEqual([
      { viewer: VIEWER, publishers: ['did:plc:a', 'did:plc:b'] },
    ])
  })

  it('keeps the answer on a miss', async () => {
    const { deps, writes } = fakeCache()
    await loadFollowedPublishers(VIEWER, deps(['did:plc:a']))
    expect(writes).toEqual([{ did: VIEWER, value: { dids: ['did:plc:a'] } }])
  })

  it('keeps a stored hit in this process too', async () => {
    // Or the memory layer only ever holds what this instance resolved itself,
    // and a redis slower than its timeout still costs the full fan-out.
    const { deps } = fakeCache({ [VIEWER]: { dids: ['did:plc:a'] } })
    await loadFollowedPublishers(VIEWER, deps(['did:plc:b']))
    expect(await cachedFollowedPublishers(VIEWER, async () => null)).toEqual([
      'did:plc:a',
    ])
  })

  it('does not give a stored hit a fresh full lifetime in this process', async () => {
    // The entry carries no expiry, so remembering it for the full TTL would let
    // an answer read near the end of its life serve for a second TTL.
    const { deps } = fakeCache({ [VIEWER]: { dids: ['did:plc:a'] } })
    await loadFollowedPublishers(VIEWER, deps(['did:plc:b']))
    vi.useFakeTimers()
    try {
      vi.advanceTimersByTime(31_000)
      expect(
        await cachedFollowedPublishers(VIEWER, async () => null),
      ).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('answers a hit without touching the appview or the store', async () => {
    const { deps, asked, publisherReads } = fakeCache({
      [VIEWER]: { dids: ['did:plc:a'] },
    })
    expect(await loadFollowedPublishers(VIEWER, deps(['did:plc:b']))).toEqual([
      'did:plc:a',
    ])
    expect(asked).toEqual([])
    expect(publisherReads).toEqual([])
  })

  it('keeps an empty answer, which is real for an account that follows no publishers', async () => {
    // Unlike cache.ts's falsy rule: the answer is stable for a new account.
    const { deps, writes } = fakeCache()
    expect(await loadFollowedPublishers(VIEWER, deps([]))).toEqual([])
    expect(writes).toEqual([{ did: VIEWER, value: { dids: [] } }])
  })

  it('asks nothing when the store has no publishers', async () => {
    const { deps, asked } = fakeCache()
    expect(
      await loadFollowedPublishers(VIEWER, deps(['did:plc:a'], [])),
    ).toEqual([])
    expect(asked).toEqual([])
  })

  it('does not cache the answer when the store had no publishers to ask about', async () => {
    // An empty store is mid-backfill or just-trimmed, not a fact about this
    // viewer, and caching it would hold the friend leg shut for the full TTL
    // with nothing reporting the leg as degraded.
    const { deps, writes } = fakeCache()
    await loadFollowedPublishers(VIEWER, deps(['did:plc:a'], []))
    expect(writes).toEqual([])
  })

  it('still caches a genuinely empty answer, which is about the viewer', async () => {
    // The distinction the case above rests on: publishers exist and the viewer
    // follows none of them.
    const { deps, writes } = fakeCache()
    await loadFollowedPublishers(VIEWER, deps([], ['did:plc:a']))
    expect(writes).toEqual([{ did: VIEWER, value: { dids: [] } }])
  })

  it('throws when the check fails with nothing cached — unknown, not empty', async () => {
    // The caller turns this into a feed leg it owns up to, not one that
    // quietly claims the viewer follows nobody.
    const { deps } = fakeCache()
    await expect(
      loadFollowedPublishers(VIEWER, deps(new Error('appview down'))),
    ).rejects.toThrow('appview down')
  })

  it('throws when the publisher read fails, rather than asking about nobody', async () => {
    // Collapsing into "there are no publishers" would cache an empty answer
    // indistinguishable from a viewer who follows none of them.
    const { deps, asked } = fakeCache()
    await expect(
      loadFollowedPublishers(VIEWER, deps([], new Error('pg down'))),
    ).rejects.toThrow('pg down')
    expect(asked).toEqual([])
  })

  it('remembers a failed check as a failure, not as an empty answer', async () => {
    const { deps, writes } = fakeCache()
    await expect(
      loadFollowedPublishers(VIEWER, deps(new Error('appview down'))),
    ).rejects.toThrow('appview down')
    expect(writes).toEqual([{ did: VIEWER, value: { failed: true } }])
  })

  it('stores a slow batch as a failure on a shorter clock', async () => {
    // It has to be stored — this is the failure that costs the whole budget, so
    // unstored it would be re-paid on every render and by every fresh instance —
    // but on its own clock, so a moment of slowness is not a minute of dark leg.
    const { deps, ttls } = fakeCache()
    await expect(
      loadFollowedPublishers(VIEWER, deps(new RelationshipsBudgetError())),
    ).rejects.toThrow('batch budget')
    expect(ttls).toEqual([15])
  })

  it('stores a broken appview on the full backoff', async () => {
    const { deps, ttls } = fakeCache()
    await expect(
      loadFollowedPublishers(VIEWER, deps(new Error('appview down'))),
    ).rejects.toThrow('appview down')
    expect(ttls).toEqual([60])
  })

  it('does not arm the appview backoff for a store failure', async () => {
    // A Postgres hiccup is not the appview's failure, and latching the breaker
    // for it would keep the leg off for a minute after the store recovered.
    const { deps, writes, asked } = fakeCache()
    const storeDown = deps([], new Error('pg down'))
    await expect(loadFollowedPublishers(VIEWER, storeDown)).rejects.toThrow(
      'pg down',
    )
    expect(writes).toEqual([])
    await expect(
      loadFollowedPublishers(VIEWER, deps(['did:plc:a'])),
    ).resolves.toEqual(['did:plc:a'])
    expect(asked.length).toBe(1)
  })

  it('backs off in this process too, for the redis that cannot store it', async () => {
    // The case the stored entry cannot cover: a redis that is down loses the
    // write, so without this every render re-pays the whole appview fan-out.
    const { deps, asked } = fakeCache()
    const noRedis = {
      ...deps(new Error('appview down')),
      readCached: async () => null,
      writeCached: async () => {
        throw new Error('redis down')
      },
    }
    await expect(loadFollowedPublishers(VIEWER, noRedis)).rejects.toThrow()
    await expect(loadFollowedPublishers(VIEWER, noRedis)).rejects.toThrow(
      'unavailable',
    )
    expect(asked.length).toBe(1)
  })

  it('still prefers a stored answer another instance wrote during the backoff', async () => {
    // The breaker is checked after the read: it exists to spare the appview,
    // not to withhold an answer that is already there.
    const { deps, store } = fakeCache()
    const failing = { ...deps(new Error('appview down')) }
    await expect(loadFollowedPublishers(VIEWER, failing)).rejects.toThrow()
    store.set(VIEWER, { dids: ['did:plc:a'] })
    expect(await loadFollowedPublishers(VIEWER, failing)).toEqual(['did:plc:a'])
  })

  it('throws on a remembered failure without re-asking', async () => {
    // Still a throw: the entry exists to stop the re-ask, not to invent an
    // answer.
    const { deps, asked } = fakeCache({ [VIEWER]: { failed: true } })
    await expect(
      loadFollowedPublishers(VIEWER, deps(['did:plc:a'])),
    ).rejects.toThrow('unavailable')
    expect(asked).toEqual([])
  })

  it('serves a cached answer even when the appview would fail', async () => {
    const { deps } = fakeCache({ [VIEWER]: { dids: ['did:plc:a'] } })
    expect(
      await loadFollowedPublishers(VIEWER, deps(new Error('appview down'))),
    ).toEqual(['did:plc:a'])
  })

  it("keys by viewer, so one account never reads another's answer", async () => {
    const other = 'did:plc:other'
    const { deps, store } = fakeCache({ [VIEWER]: { dids: ['did:plc:a'] } })
    expect(await loadFollowedPublishers(other, deps(['did:plc:b']))).toEqual([
      'did:plc:b',
    ])
    expect(store.get(VIEWER)).toEqual({ dids: ['did:plc:a'] })
  })

  it('shares one resolution between concurrent misses for the same viewer', async () => {
    const { deps, asked, publisherReads } = fakeCache()
    const shared = deps(['did:plc:a'])
    const [first, second] = await Promise.all([
      loadFollowedPublishers(VIEWER, shared),
      loadFollowedPublishers(VIEWER, shared),
    ])
    expect(first).toEqual(['did:plc:a'])
    expect(second).toEqual(['did:plc:a'])
    expect(asked.length).toBe(1)
    expect(publisherReads.length).toBe(1)
  })

  it('clears the in-flight entry when the check rejects', async () => {
    // Or one appview blip outlives even the backoff entry. readCached answers
    // null and the memory layer is cleared between the calls, so the in-flight
    // map is the only thing either could be held by.
    const asked: string[] = []
    const failing: FollowedPublisherDeps = {
      loadPublishers: async () => ['did:plc:a'],
      fetchFollowedAmong: async (did) => {
        asked.push(did)
        throw new Error('appview down')
      },
      readCached: async () => null,
      writeCached: async () => {},
    }
    await expect(loadFollowedPublishers(VIEWER, failing)).rejects.toThrow(
      'appview down',
    )
    resetFollowsMemory()
    await expect(loadFollowedPublishers(VIEWER, failing)).rejects.toThrow(
      'appview down',
    )
    expect(asked).toEqual([VIEWER, VIEWER])
  })

  it('answers a second read from this process, without touching redis', async () => {
    // A redis slower than REDIS_TIMEOUT_MS reads as a miss, and a miss here is
    // the whole appview fan-out on the critical path.
    const { deps, asked, publisherReads } = fakeCache()
    const noRedis = {
      ...deps(['did:plc:a']),
      readCached: async () => null,
      writeCached: async () => {},
    }
    expect(await loadFollowedPublishers(VIEWER, noRedis)).toEqual(['did:plc:a'])
    expect(await loadFollowedPublishers(VIEWER, noRedis)).toEqual(['did:plc:a'])
    expect(asked.length).toBe(1)
    expect(publisherReads.length).toBe(1)
  })

  it("counts this process's own answer as warm", async () => {
    // Or a redis slower than its timeout would hide an answer this instance
    // already has, and /activity would lose the widening it paid for.
    const { deps } = fakeCache()
    const noRedis = {
      ...deps(['did:plc:a']),
      readCached: async () => null,
      writeCached: async () => {},
    }
    await loadFollowedPublishers(VIEWER, noRedis)
    expect(await cachedFollowedPublishers(VIEWER, async () => null)).toEqual([
      'did:plc:a',
    ])
  })

  it('reads the warm answer without launching the fan-out', async () => {
    // What /activity passes: paying the appview batch and then not waiting for
    // it would cache nothing, since the function may freeze on responding.
    const asked: string[] = []
    expect(
      await cachedFollowedPublishers(VIEWER, async (did) => {
        asked.push(did)
        return { dids: ['did:plc:a'] }
      }),
    ).toEqual(['did:plc:a'])
    expect(asked).toEqual([VIEWER])
  })

  it('reads a miss and a remembered failure alike as no answer', async () => {
    // Null rather than empty: the caller skips its widening instead of taking
    // "follows nobody" as a fact.
    expect(await cachedFollowedPublishers(VIEWER, async () => null)).toBeNull()
    expect(
      await cachedFollowedPublishers(VIEWER, async () => ({ failed: true })),
    ).toBeNull()
  })

  it('does not share a resolution across viewers', async () => {
    const other = 'did:plc:other'
    const { deps, asked } = fakeCache()
    const shared = deps([])
    await Promise.all([
      loadFollowedPublishers(VIEWER, shared),
      loadFollowedPublishers(other, shared),
    ])
    expect(asked.map((a) => a.viewer).sort()).toEqual([VIEWER, other].sort())
  })
})
