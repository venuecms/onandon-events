import { describe, expect, it } from 'vitest'
import type { FetchLike } from '../events/backfill.ts'
import { fetchActorProfile, fetchActorProfiles } from './appview.ts'

const DID = 'did:plc:venue'
const APPVIEW = 'https://appview.test'

// getProfiles' own per-request limit, which the module keeps private; the
// batch tests below count rounds in units of it.
const PROFILES_BATCH_SIZE = 25

describe('fetchActorProfile', () => {
  it('resolves identity through app.bsky.actor.getProfile', async () => {
    const calls: string[] = []
    const fetchFn: FetchLike = async (url) => {
      calls.push(url)
      return {
        ok: true,
        status: 200,
        json: async () => ({
          handle: 'venue.example.com',
          displayName: 'The Venue',
        }),
      }
    }
    expect(await fetchActorProfile(DID, fetchFn, APPVIEW)).toEqual({
      handle: 'venue.example.com',
      displayName: 'The Venue',
    })
    expect(calls).toEqual([
      `${APPVIEW}/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(DID)}`,
    ])
  })

  it('degrades to null on http errors, thrown fetches, and junk bodies', async () => {
    const notOk: FetchLike = async () => ({
      ok: false,
      status: 404,
      json: async () => ({}),
    })
    expect(await fetchActorProfile(DID, notOk, APPVIEW)).toBeNull()

    const throwing: FetchLike = async () => {
      throw new Error('appview down')
    }
    expect(await fetchActorProfile(DID, throwing, APPVIEW)).toBeNull()

    const junk: FetchLike = async () => ({
      ok: true,
      status: 200,
      json: async () => 'nope',
    })
    expect(await fetchActorProfile(DID, junk, APPVIEW)).toBeNull()
  })
})

describe('fetchActorProfiles', () => {
  it('resolves a batch in one getProfiles call, keyed by DID', async () => {
    const other = 'did:plc:other'
    const calls: string[] = []
    const fetchFn: FetchLike = async (url) => {
      calls.push(url)
      return {
        ok: true,
        status: 200,
        json: async () => ({
          profiles: [
            { did: DID, handle: 'venue.example.com', displayName: 'Venue' },
            { did: other, handle: 'other.example.com' },
          ],
        }),
      }
    }
    const out = await fetchActorProfiles([DID, other, DID], fetchFn, APPVIEW)
    expect(out.get(DID)).toEqual({
      handle: 'venue.example.com',
      displayName: 'Venue',
    })
    expect(out.get(other)).toEqual({ handle: 'other.example.com' })
    expect(calls).toEqual([
      `${APPVIEW}/xrpc/app.bsky.actor.getProfiles?actors=${encodeURIComponent(DID)}&actors=${encodeURIComponent(other)}`,
    ])
  })

  it('walks many batches through a bounded pool, not one burst (VEN-1017)', async () => {
    // A grouped activity page's actor count scales with the social log, not
    // with its own card count, so this input can run to hundreds — and an
    // unbounded Promise.all would open that many sockets against the public
    // appview at once.
    const dids = Array.from({ length: 220 }, (_, i) => `did:plc:a${i}`)
    let inFlight = 0
    let peak = 0
    let batches = 0
    const fetchFn: FetchLike = async (url) => {
      batches += 1
      inFlight += 1
      peak = Math.max(peak, inFlight)
      await Promise.resolve()
      inFlight -= 1
      const actors = [...new URL(url).searchParams.getAll('actors')]
      return {
        ok: true,
        status: 200,
        json: async () => ({
          profiles: actors.map((did) => ({ did, handle: `${did}.test` })),
        }),
      }
    }
    const out = await fetchActorProfiles(dids, fetchFn, APPVIEW)
    // 220 actors at 25 per request, every one resolved.
    expect(batches).toBe(Math.ceil(220 / PROFILES_BATCH_SIZE))
    expect(out.size).toBe(220)
    // Bounded, and wide enough that the largest input the activity page
    // produces (320 DIDs = 13 chunks) is two rounds rather than four.
    expect(peak).toBeLessThanOrEqual(8)
    expect(peak).toBeLessThan(batches)
  })

  it('abandons the walk when the whole thing runs long', async () => {
    // Four rounds of a hanging appview used to stack four per-request
    // timeouts on the For You handler's critical path. Past the walk's own
    // budget it keeps what resolved and leaves the rest unnamed, which the
    // activity phrases already render as a count.
    const dids = Array.from({ length: 220 }, (_, i) => `did:plc:a${i}`)
    const real = Date.now
    let clock = real()
    // Each request costs 3s of wall clock, so the second round is already
    // past a 4s budget.
    Date.now = () => clock
    try {
      const fetchFn: FetchLike = async (url) => {
        clock += 3000
        const actors = new URL(url).searchParams.getAll('actors')
        return {
          ok: true,
          status: 200,
          json: async () => ({
            profiles: actors.map((did) => ({ did, handle: `${did}.test` })),
          }),
        }
      }
      const out = await fetchActorProfiles(dids, fetchFn, APPVIEW)
      // Keeps whole chunks — a request in flight is paid for — and stops well
      // short of the nine the full list needs. Not pinned to an exact count:
      // how many workers claim before the budget runs out depends on how the
      // rounds interleave, and the invariant is "some, not all".
      expect(out.size).toBeGreaterThan(0)
      expect(out.size % PROFILES_BATCH_SIZE).toBe(0)
      expect(out.size).toBeLessThan(dids.length)
      // And what it did resolve is intact, not half-written.
      for (const profile of out.values()) {
        expect(profile.handle).toMatch(/\.test$/)
      }
    } finally {
      Date.now = real
    }
  })

  it('degrades a failed batch to an empty map, never an error', async () => {
    const throwing: FetchLike = async () => {
      throw new Error('appview down')
    }
    expect((await fetchActorProfiles([DID], throwing, APPVIEW)).size).toBe(0)
    const junk: FetchLike = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ profiles: 'nope' }),
    })
    expect((await fetchActorProfiles([DID], junk, APPVIEW)).size).toBe(0)
  })
})
