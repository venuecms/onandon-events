import { describe, expect, it } from 'vitest'
import type { FetchLike } from '#/lib/events/backfill'
import { fetchActorProfile, fetchActorProfiles } from './appview'

const DID = 'did:plc:venue'
const APPVIEW = 'https://appview.test'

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
