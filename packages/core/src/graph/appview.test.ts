import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FetchLike } from '../events/backfill.ts'
import { fetchFollowedAmong, RelationshipsBudgetError } from './appview.ts'

const VIEWER = 'did:plc:viewer'
const APPVIEW = 'https://appview.test'

function relationshipsResponse(followed: string[], all: string[]) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      actor: VIEWER,
      relationships: all.map((did) =>
        followed.includes(did)
          ? { did, following: `at://${VIEWER}/app.bsky.graph.follow/x` }
          : { did },
      ),
    }),
  }
}

describe('fetchFollowedAmong', () => {
  it('returns the DIDs whose relationship carries a following uri', async () => {
    const calls: string[] = []
    const fetchFn: FetchLike = async (url) => {
      calls.push(url)
      return relationshipsResponse(
        ['did:plc:friend'],
        ['did:plc:friend', 'did:plc:stranger'],
      )
    }
    const out = await fetchFollowedAmong(
      VIEWER,
      ['did:plc:friend', 'did:plc:stranger'],
      fetchFn,
      APPVIEW,
    )
    expect(out).toEqual(new Set(['did:plc:friend']))
    expect(calls).toEqual([
      `${APPVIEW}/xrpc/app.bsky.graph.getRelationships?actor=${encodeURIComponent(VIEWER)}&others=${encodeURIComponent('did:plc:friend')}&others=${encodeURIComponent('did:plc:stranger')}`,
    ])
  })

  it('dedupes input and never asks about the viewer themself', async () => {
    const calls: string[] = []
    const fetchFn: FetchLike = async (url) => {
      calls.push(url)
      return relationshipsResponse(['did:plc:friend'], ['did:plc:friend'])
    }
    const out = await fetchFollowedAmong(
      VIEWER,
      ['did:plc:friend', 'did:plc:friend', VIEWER],
      fetchFn,
      APPVIEW,
    )
    expect(out).toEqual(new Set(['did:plc:friend']))
    expect(calls).toHaveLength(1)
    expect(calls[0]).not.toContain(`others=${encodeURIComponent(VIEWER)}`)
  })

  it('asks nothing when every candidate is the viewer or absent', async () => {
    let called = false
    const fetchFn: FetchLike = async () => {
      called = true
      return relationshipsResponse([], [])
    }
    expect(
      await fetchFollowedAmong(VIEWER, [VIEWER], fetchFn, APPVIEW),
    ).toEqual(new Set())
    expect(await fetchFollowedAmong(VIEWER, [], fetchFn, APPVIEW)).toEqual(
      new Set(),
    )
    expect(called).toBe(false)
  })

  it('splits past 30 others into batches and merges the results', async () => {
    const dids = Array.from({ length: 31 }, (_, i) => `did:plc:actor${i}`)
    const calls: string[] = []
    const fetchFn: FetchLike = async (url) => {
      calls.push(url)
      const batch = [...url.matchAll(/others=([^&]+)/g)].map((m) =>
        decodeURIComponent(m[1]),
      )
      return relationshipsResponse(batch, batch)
    }
    const out = await fetchFollowedAmong(VIEWER, dids, fetchFn, APPVIEW)
    expect(calls).toHaveLength(2)
    expect(out).toEqual(new Set(dids))
  })

  it('walks a large input through a bounded worker pool, never one burst', async () => {
    const dids = Array.from({ length: 300 }, (_, i) => `did:plc:actor${i}`)
    let inFlight = 0
    let maxInFlight = 0
    const fetchFn: FetchLike = async (url) => {
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise((r) => setTimeout(r, 0))
      inFlight--
      const batch = [...url.matchAll(/others=([^&]+)/g)].map((m) =>
        decodeURIComponent(m[1]),
      )
      return relationshipsResponse(batch, batch)
    }
    const out = await fetchFollowedAmong(VIEWER, dids, fetchFn, APPVIEW)
    expect(out).toEqual(new Set(dids))
    expect(maxInFlight).toBeLessThanOrEqual(4)
    expect(maxInFlight).toBeGreaterThan(1)
  })

  it('throws on any failing chunk — a failed walk is unknown, not empty', async () => {
    const notOk: FetchLike = async () => ({
      ok: false,
      status: 500,
      json: async () => ({}),
    })
    await expect(
      fetchFollowedAmong(VIEWER, ['did:plc:friend'], notOk, APPVIEW),
    ).rejects.toThrow('status 500')

    const throwing: FetchLike = async () => {
      throw new Error('appview down')
    }
    await expect(
      fetchFollowedAmong(VIEWER, ['did:plc:friend'], throwing, APPVIEW),
    ).rejects.toThrow('appview down')

    const junk: FetchLike = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ relationships: 'nope' }),
    })
    await expect(
      fetchFollowedAmong(VIEWER, ['did:plc:friend'], junk, APPVIEW),
    ).rejects.toThrow('unrecognizable body')
  })
})

describe('fetchFollowedAmong batch budget (VEN-1086)', () => {
  const MANY = Array.from({ length: 300 }, (_, i) => `did:plc:d${i}`)

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('reports running out of budget as that, not as an appview failure', async () => {
    vi.stubGlobal('fetch', async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
      return relationshipsResponse([], [])
    })
    await expect(
      fetchFollowedAmong(VIEWER, MANY, undefined, APPVIEW, 20),
    ).rejects.toBeInstanceOf(RelationshipsBudgetError)
  })

  it('throws rather than answering with the chunks it did get', async () => {
    let served = 0
    const slow: FetchLike = async () => {
      served++
      await new Promise((resolve) => setTimeout(resolve, 15))
      return relationshipsResponse([], [])
    }
    await expect(
      fetchFollowedAmong(VIEWER, MANY, slow, APPVIEW, 20),
    ).rejects.toThrow('batch budget')
    expect(served).toBeGreaterThan(0)
    expect(served).toBeLessThan(MANY.length / 30)
  })

  it('walks the whole batch when no budget is given', async () => {
    let served = 0
    const fast: FetchLike = async () => {
      served++
      return relationshipsResponse([MANY[0]], [MANY[0]])
    }
    const out = await fetchFollowedAmong(VIEWER, MANY, fast, APPVIEW)
    expect(served).toBe(10)
    expect([...out]).toEqual([MANY[0]])
  })

  it('answers normally when the batch fits inside its budget', async () => {
    let served = 0
    const fast: FetchLike = async () => {
      served++
      return relationshipsResponse([MANY[0]], [MANY[0]])
    }
    const out = await fetchFollowedAmong(VIEWER, MANY, fast, APPVIEW, 60_000)
    expect(served).toBe(10)
    expect([...out]).toEqual([MANY[0]])
  })

  it('does not overshoot the budget by the wave in flight', async () => {
    const budgetMs = 20
    const start = Date.now()
    const stuck: FetchLike = async () => {
      await new Promise((resolve) => setTimeout(resolve, 2000))
      return relationshipsResponse([], [])
    }
    await expect(
      fetchFollowedAmong(VIEWER, MANY, stuck, APPVIEW, budgetMs),
    ).rejects.toBeInstanceOf(RelationshipsBudgetError)
    expect(Date.now() - start).toBeLessThan(1000)
  })

  it('holds the whole batch to one budget, not each request to its own', async () => {
    const perRequestMs = 5
    let served = 0
    const slow: FetchLike = async () => {
      served++
      await new Promise((resolve) => setTimeout(resolve, perRequestMs))
      return relationshipsResponse([], [])
    }
    await expect(
      fetchFollowedAmong(VIEWER, MANY, slow, APPVIEW, perRequestMs),
    ).rejects.toThrow('batch budget')
    expect(served).toBeLessThan(MANY.length / 30)
  })
})
