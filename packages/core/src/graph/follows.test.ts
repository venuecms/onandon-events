import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cachedFollowedPublishers,
  loadFollowedPublishers,
  resetFollowsMemory,
} from './follows.ts'
import { RelationshipsBudgetError } from './appview.ts'
import type { CachedFollowed, FollowedPublisherDeps } from './follows.ts'

const VIEWER = 'did:plc:viewer'

function fakeCache(seed: Record<string, CachedFollowed> = {}) {
  const store = new Map<string, CachedFollowed>(Object.entries(seed))
  const asked: Array<{ viewer: string; publishers: string[] }> = []
  const writes: Array<{ did: string; value: CachedFollowed }> = []
  const ttls: Array<number | undefined> = []
  const publisherReads: number[] = []
  const backoffs: Array<{ did: string; pauseSeconds: number }> = []
  let backoffHeld = false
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
    readBackoff: async () => backoffHeld,
    writeBackoff: async (viewerDid, pauseSeconds) => {
      backoffs.push({ did: viewerDid, pauseSeconds })
      backoffHeld = true
    },
  })
  const holdBackoff = () => {
    backoffHeld = true
  }
  return {
    deps,
    asked,
    writes,
    store,
    publisherReads,
    ttls,
    backoffs,
    holdBackoff,
  }
}

describe('loadFollowedPublishers (VEN-1086)', () => {
  beforeEach(resetFollowsMemory)

  it("asks the appview about the store's publishers, not about the viewer's follows", async () => {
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
    const { deps } = fakeCache({
      [VIEWER]: { dids: ['did:plc:a'], fetchedAt: Date.now() },
    })
    await loadFollowedPublishers(VIEWER, deps(['did:plc:b']))
    expect(await cachedFollowedPublishers(VIEWER, async () => null)).toEqual([
      'did:plc:a',
    ])
  })

  it('does not give a stored hit a fresh full lifetime in this process', async () => {
    const { deps } = fakeCache({
      [VIEWER]: { dids: ['did:plc:a'], fetchedAt: Date.now() },
    })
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
      [VIEWER]: { dids: ['did:plc:a'], fetchedAt: Date.now() },
    })
    expect(await loadFollowedPublishers(VIEWER, deps(['did:plc:b']))).toEqual([
      'did:plc:a',
    ])
    expect(asked).toEqual([])
    expect(publisherReads).toEqual([])
  })

  it('keeps an empty answer, which is real for an account that follows no publishers', async () => {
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
    const { deps, writes } = fakeCache()
    await loadFollowedPublishers(VIEWER, deps(['did:plc:a'], []))
    expect(writes).toEqual([])
  })

  it('still caches a genuinely empty answer, which is about the viewer', async () => {
    const { deps, writes } = fakeCache()
    await loadFollowedPublishers(VIEWER, deps([], ['did:plc:a']))
    expect(writes).toEqual([{ did: VIEWER, value: { dids: [] } }])
  })

  it('throws when the check fails with nothing cached — unknown, not empty', async () => {
    const { deps } = fakeCache()
    await expect(
      loadFollowedPublishers(VIEWER, deps(new Error('appview down'))),
    ).rejects.toThrow('appview down')
  })

  it('throws when the publisher read fails, rather than asking about nobody', async () => {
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
    const { deps, store } = fakeCache()
    const failing = { ...deps(new Error('appview down')) }
    await expect(loadFollowedPublishers(VIEWER, failing)).rejects.toThrow()
    store.set(VIEWER, { dids: ['did:plc:a'] })
    expect(await loadFollowedPublishers(VIEWER, failing)).toEqual(['did:plc:a'])
  })

  it('throws on a remembered failure without re-asking', async () => {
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
    const asked: string[] = []
    const failing: FollowedPublisherDeps = {
      loadPublishers: async () => ['did:plc:a'],
      fetchFollowedAmong: async (did) => {
        asked.push(did)
        throw new Error('appview down')
      },
      readCached: async () => null,
      writeCached: async () => {},
      readBackoff: async () => false,
      writeBackoff: async () => {},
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
    const asked: string[] = []
    expect(
      await cachedFollowedPublishers(VIEWER, async (did) => {
        asked.push(did)
        return { dids: ['did:plc:a'], fetchedAt: Date.now() }
      }),
    ).toEqual(['did:plc:a'])
    expect(asked).toEqual([VIEWER])
  })

  it('reads a stale answer as no answer, having no way to refresh it', async () => {
    expect(
      await cachedFollowedPublishers(VIEWER, async () => ({
        dids: ['did:plc:a'],
        fetchedAt: 0,
      })),
    ).toBeNull()
  })

  it('reads a miss and a remembered failure alike as no answer', async () => {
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

describe('stale stored answers (VEN-1186)', () => {
  beforeEach(resetFollowsMemory)

  it('serves a stale answer at once and refreshes it in the background', async () => {
    const { deps, writes, asked } = fakeCache({
      [VIEWER]: { dids: ['did:plc:old'], fetchedAt: 0 },
    })
    await expect(
      loadFollowedPublishers(VIEWER, deps(['did:plc:new'])),
    ).resolves.toEqual(['did:plc:old'])
    await vi.waitFor(() =>
      expect(writes).toEqual([
        { did: VIEWER, value: { dids: ['did:plc:new'] } },
      ]),
    )
    expect(asked).toHaveLength(1)
  })

  it('launches no refresh for a fresh answer', async () => {
    const { deps, asked } = fakeCache({
      [VIEWER]: { dids: ['did:plc:kept'], fetchedAt: Date.now() },
    })
    await expect(
      loadFollowedPublishers(VIEWER, deps(['did:plc:unused'])),
    ).resolves.toEqual(['did:plc:kept'])
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(asked).toHaveLength(0)
  })

  it('treats an answer from before the stamp existed as stale', async () => {
    const { deps, writes } = fakeCache({
      [VIEWER]: { dids: ['did:plc:old'] },
    })
    await expect(
      loadFollowedPublishers(VIEWER, deps(['did:plc:new'])),
    ).resolves.toEqual(['did:plc:old'])
    await vi.waitFor(() =>
      expect(writes).toEqual([
        { did: VIEWER, value: { dids: ['did:plc:new'] } },
      ]),
    )
  })

  it('keeps the stale answer when the refresh fails, and backs off re-asking', async () => {
    const { deps, writes, asked, backoffs } = fakeCache({
      [VIEWER]: { dids: ['did:plc:old'], fetchedAt: 0 },
    })
    const failing = deps(new Error('appview down'))

    await expect(loadFollowedPublishers(VIEWER, failing)).resolves.toEqual([
      'did:plc:old',
    ])
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    // The failure must not displace the serveable stored answer.
    expect(writes).toEqual([])
    await vi.waitFor(() =>
      expect(backoffs).toEqual([{ did: VIEWER, pauseSeconds: 60 }]),
    )

    await expect(loadFollowedPublishers(VIEWER, failing)).resolves.toEqual([
      'did:plc:old',
    ])
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(asked).toHaveLength(1)
  })

  it('honours a backoff armed by another instance', async () => {
    const { deps, asked, holdBackoff } = fakeCache({
      [VIEWER]: { dids: ['did:plc:old'], fetchedAt: 0 },
    })
    holdBackoff()

    await expect(
      loadFollowedPublishers(VIEWER, deps(['did:plc:new'])),
    ).resolves.toEqual(['did:plc:old'])
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(asked).toHaveLength(0)
  })

  it('shares one background refresh across stale reads', async () => {
    const { deps, asked, writes } = fakeCache({
      [VIEWER]: { dids: ['did:plc:old'], fetchedAt: 0 },
    })
    let release: (dids: Set<string>) => void = () => undefined
    const gated = new Promise<Set<string>>((resolve) => {
      release = resolve
    })
    const d: FollowedPublisherDeps = {
      ...deps(['did:plc:unused']),
      fetchFollowedAmong: (viewerDid, dids) => {
        asked.push({ viewer: viewerDid, publishers: [...dids] })
        return gated
      },
    }
    resetFollowsMemory()
    await loadFollowedPublishers(VIEWER, d)
    resetFollowsMemory()
    await loadFollowedPublishers(VIEWER, d)
    expect(asked).toHaveLength(1)
    release(new Set(['did:plc:new']))
    await vi.waitFor(() =>
      expect(writes).toEqual([
        { did: VIEWER, value: { dids: ['did:plc:new'] } },
      ]),
    )
  })
})
