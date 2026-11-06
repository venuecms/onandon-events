import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import {
  ACTIVITY_QUERY_PREFIX,
  activityQuery,
  venueActivityQuery,
} from './queries'
import type { ActivityPayload } from './types'

const payload: ActivityPayload = { signedIn: true, items: [], degraded: false }

// The resolver react-query hands a per-entry staleTime, taken off the real
// option type so this harness can't drift from the signature it stands in
// for. Off activityQuery's options; venueActivityQuery's resolver differs
// only in its query key type, so the one derived shape serves both.
type StaleTimeFn = Extract<
  ReturnType<typeof activityQuery>['staleTime'],
  (...args: never) => unknown
>

// One resolver harness for every activity query factory: react-query types
// the staleTime callback by the factory's own query key, so the stub is cast
// once here — to the derived type above — instead of once per factory.
function resolveStaleTime(
  options: { staleTime?: unknown },
  data: ActivityPayload | undefined,
): number {
  const { staleTime } = options
  if (typeof staleTime !== 'function') {
    throw new Error('expected a per-entry resolver')
  }
  const resolved = (staleTime as StaleTimeFn)({
    state: { data },
  } as Parameters<StaleTimeFn>[0])
  if (typeof resolved !== 'number') {
    throw new Error('expected a numeric staleTime')
  }
  return resolved
}

function staleTimeFor(data: ActivityPayload | undefined): number {
  return resolveStaleTime(activityQuery('did:plc:alice'), data)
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
    expect(resolveStaleTime(activityQuery(null), payload)).toBe(0)
    expect(
      resolveStaleTime(activityQuery(null), { ...payload, signedIn: false }),
    ).toBeGreaterThan(0)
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

  it('keys the entry by the account and the viewer', () => {
    // The account because that is what the payload is about; the viewer
    // because the payload still carries their saved stars and signed-in copy
    // — an entry that survived a logout would render the previous viewer's
    // stars on the next one's page.
    const alice = venueActivityQuery(venue, 'did:plc:alice').queryKey
    expect(alice).toEqual(['activity', 'venue', venue, 'did:plc:alice'])
    expect(alice).not.toEqual(venueActivityQuery(venue, 'did:plc:bob').queryKey)
    expect(alice).not.toEqual(
      venueActivityQuery('did:plc:other', 'did:plc:alice').queryKey,
    )
    expect(venueActivityQuery(venue, null).queryKey).toEqual([
      'activity',
      'venue',
      venue,
      '',
    ])
  })

  it('sits under the prefix the save/follow invalidation sweeps', () => {
    // invalidateCuratedFeeds and patchFollowedVenues invalidate by
    // ACTIVITY_QUERY_PREFIX because activity payloads carry the viewer's
    // saved stars. A venue-activity key outside that prefix would keep a
    // pre-toggle star for the rest of its window after a save made from the
    // event page's own column.
    const key = venueActivityQuery(venue, 'did:plc:alice').queryKey
    expect(key.slice(0, ACTIVITY_QUERY_PREFIX.length)).toEqual([
      ...ACTIVITY_QUERY_PREFIX,
    ])
  })

  it('holds healthy answers and drops the ones activityQuery drops', () => {
    // Same keep/drop rule as the main activity entry, for the same reasons:
    // a degraded payload has nothing in the page to retry it, and one that
    // disagrees about who is looking is another viewer's stars.
    const signedIn = (data: ActivityPayload | undefined) =>
      resolveStaleTime(venueActivityQuery(venue, 'did:plc:alice'), data)
    expect(signedIn(payload)).toBeGreaterThan(0)
    expect(signedIn({ ...payload, degraded: true })).toBe(0)
    expect(signedIn(undefined)).toBe(0)
    expect(signedIn({ ...payload, signedIn: false })).toBe(0)
    expect(
      resolveStaleTime(venueActivityQuery(venue, null), {
        ...payload,
        signedIn: false,
      }),
    ).toBeGreaterThan(0)
  })

  it('never re-reads on window focus', () => {
    expect(
      venueActivityQuery(venue, 'did:plc:alice').refetchOnWindowFocus,
    ).toBe(false)
  })
})
