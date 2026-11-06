import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { activityQuery, venueActivityQuery } from './queries'
import type { ActivityPayload } from './types'

const payload: ActivityPayload = { signedIn: true, items: [], degraded: false }

// The query react-query hands the staleTime resolver. Taken off the real
// option type so this can't drift from the signature it stands in for; only
// `state.data` is read, so a stub of that shape is enough.
type StaleTimeFn = Extract<
  ReturnType<typeof activityQuery>['staleTime'],
  (...args: never) => unknown
>

function staleTimeFor(
  data: ActivityPayload | undefined,
): ReturnType<StaleTimeFn> {
  const { staleTime } = activityQuery('did:plc:alice')
  if (typeof staleTime !== 'function') {
    throw new Error('expected a per-entry resolver')
  }
  return staleTime({ state: { data } } as Parameters<StaleTimeFn>[0])
}

describe('activityQuery', () => {
  it('keys the entry by the viewer, so a logout cannot serve the wrong feed', () => {
    // The feed is scoped to the people the viewer follows (VEN-869). A key
    // without the viewer would survive a logout in the same tab and show the
    // next person the previous one's scoped activity.
    const alice = activityQuery('did:plc:alice').queryKey
    const bob = activityQuery('did:plc:bob').queryKey
    expect(alice).not.toEqual(bob)
    expect(alice).toEqual(['activity', 'did:plc:alice'])
    // Signed out the feed is network-wide and public, so it still has an
    // entry — one shared by every signed-out visitor to this browser.
    expect(activityQuery(null).queryKey).toEqual(['activity', ''])
  })

  it('holds a healthy answer long enough for the tap after a hover to be free', () => {
    // The whole point of routing this through the cache: with
    // `defaultPreload: 'intent'` the hover already ran the loader once, and a
    // staleTime of 0 would make the navigation re-pay the entire read.
    expect(staleTimeFor(payload)).toBeGreaterThan(0)
  })

  it('never holds on to a degraded answer', () => {
    // "Activity couldn't be loaded right now" with nothing in the page to
    // retry it: holding that for the window would make one failed follow walk
    // follow the viewer across every navigation.
    expect(staleTimeFor({ ...payload, degraded: true })).toBe(0)
    // Nor an entry with nothing in it at all.
    expect(staleTimeFor(undefined)).toBe(0)
  })

  it('never holds on to an answer that disagrees about who is looking', () => {
    // Session restore degrades to null on any transient failure, and this read
    // answers that with the honest signed-out feed: network-wide, every star
    // empty, `degraded: false`. Cached under a signed-in viewer's key that
    // would be strangers' activity, and the root loader (staleTime Infinity)
    // never changes the key to escape it — the loader used to re-read on every
    // navigation and recover by itself.
    expect(staleTimeFor({ ...payload, signedIn: false })).toBe(0)
    // And the mirror image: a signed-out visitor must not hold a payload that
    // came back scoped to someone.
    const { staleTime } = activityQuery(null)
    if (typeof staleTime !== 'function') {
      throw new Error('expected a per-entry resolver')
    }
    const signedOut = (data: ActivityPayload) =>
      staleTime({ state: { data } } as Parameters<StaleTimeFn>[0])
    expect(signedOut(payload)).toBe(0)
    expect(signedOut({ ...payload, signedIn: false })).toBeGreaterThan(0)
  })

  it('never re-reads on window focus', () => {
    // A refocus is not a new visit, and this read is a follow walk plus two
    // appview fetches. Not even for the entries staleTime refuses to keep:
    // both of their causes can be permanent (a dead OAuth grant, a DID the
    // Bluesky appview won't resolve), so a focus retry would re-pay this
    // forever and never agree. Their mount re-read is the recovery.
    expect(activityQuery('did:plc:alice').refetchOnWindowFocus).toBe(false)
  })

  it('answers the navigation that follows a preload from the preload fetch', async () => {
    let calls = 0
    const client = new QueryClient()
    const options = {
      ...activityQuery('did:plc:alice'),
      queryFn: () => {
        calls++
        return Promise.resolve(payload)
      },
    }
    // The router's preload on hover, then the loader run on the click — both
    // through fetchQuery, which is what the loader calls, so this would catch
    // a staleTime that stopped covering the gap between them.
    await client.fetchQuery(options)
    await client.fetchQuery(options)
    expect(calls).toBe(1)
    expect(client.getQueryData(options.queryKey)).toEqual(payload)
  })
})

describe('venueActivityQuery (VEN-1037)', () => {
  const venue = 'did:plc:venue'

  // As StaleTimeFn above, off this query's own option type: the two resolvers
  // take differently keyed queries, so one stub type cannot stand in for both.
  type VenueStaleTimeFn = Extract<
    ReturnType<typeof venueActivityQuery>['staleTime'],
    (...args: never) => unknown
  >

  function staleTimeFor(
    viewerDid: string | null,
    data: ActivityPayload | undefined,
  ): number {
    const { staleTime } = venueActivityQuery(venue, viewerDid)
    if (typeof staleTime !== 'function') {
      throw new Error('expected a per-entry resolver')
    }
    const resolved = staleTime({
      state: { data },
    } as Parameters<VenueStaleTimeFn>[0])
    if (typeof resolved !== 'number') {
      throw new Error('expected a numeric staleTime')
    }
    return resolved
  }

  it('keys the entry by the account and the viewer', () => {
    // The account because that is what the payload is about; the viewer
    // because the payload still carries their saved stars and signed-in copy
    // — an entry that survived a logout would render the previous viewer's
    // stars on the next one's page.
    const alice = venueActivityQuery(venue, 'did:plc:alice').queryKey
    expect(alice).toEqual(['venue-activity', venue, 'did:plc:alice'])
    expect(alice).not.toEqual(venueActivityQuery(venue, 'did:plc:bob').queryKey)
    expect(alice).not.toEqual(
      venueActivityQuery('did:plc:other', 'did:plc:alice').queryKey,
    )
    expect(venueActivityQuery(venue, null).queryKey).toEqual([
      'venue-activity',
      venue,
      '',
    ])
  })

  it('holds healthy answers and drops the ones activityQuery drops', () => {
    // Same keep/drop rule as the main activity entry, for the same reasons:
    // a degraded payload has nothing in the page to retry it, and one that
    // disagrees about who is looking is another viewer's stars.
    expect(staleTimeFor('did:plc:alice', payload)).toBeGreaterThan(0)
    expect(staleTimeFor('did:plc:alice', { ...payload, degraded: true })).toBe(
      0,
    )
    expect(staleTimeFor('did:plc:alice', undefined)).toBe(0)
    expect(staleTimeFor('did:plc:alice', { ...payload, signedIn: false })).toBe(
      0,
    )
    expect(staleTimeFor(null, { ...payload, signedIn: false })).toBeGreaterThan(
      0,
    )
  })

  it('never re-reads on window focus', () => {
    expect(
      venueActivityQuery(venue, 'did:plc:alice').refetchOnWindowFocus,
    ).toBe(false)
  })
})
