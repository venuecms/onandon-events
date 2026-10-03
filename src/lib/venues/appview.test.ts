import { describe, expect, it } from 'vitest'
import type { FetchLike } from '#/lib/events/backfill'
import { fetchActorProfile } from './appview'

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
