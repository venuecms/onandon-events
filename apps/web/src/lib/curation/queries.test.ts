import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { activityQuery } from '#/lib/activity/queries'
import { sessionQuery } from '#/lib/auth/session-query'
import {
  discoveryQuery,
  followSuggestionsQuery,
} from '#/lib/onboarding/queries'
import {
  FOR_YOU_REFETCH_DELAY_MS,
  forYouEarlierQuery,
  forYouFilteredQuery,
  forYouQuery,
  invalidateCuratedFeeds,
  patchFollowedVenues,
  savedQuery,
} from './queries'
import type { InfiniteData } from '@tanstack/react-query'
import type { ActivityPayload } from '#/lib/activity/types'
import type { SessionUser } from '@onandon/events-contracts'
import type { EarlierFeedPayload, ForYouPayload, SavedPayload } from './types'

const VIEWER = 'did:plc:alice'

function seededSession() {
  const client = new QueryClient()
  const user: SessionUser = { did: VIEWER, handle: 'alice.test' }
  client.setQueryData(sessionQuery().queryKey, user)
  return client
}

function settled(): Promise<void> {
  return new Promise((resolve) =>
    setTimeout(resolve, FOR_YOU_REFETCH_DELAY_MS + 150),
  )
}

const payload: ForYouPayload = {
  feed: {
    signedIn: true,
    did: VIEWER,
    items: [],
    followedDids: [],
    claimedVenues: [],
    friendsDegraded: false,
    degraded: false,
  },
  activity: { signedIn: true, items: [], degraded: false },
  modes: [],
  topics: [],
}

const saved: SavedPayload = {
  signedIn: true,
  did: VIEWER,
  items: [],
  unavailable: 0,
  complete: true,
  claimedVenues: [],
  degraded: false,
}

type StaleTimeFn = Extract<
  ReturnType<typeof forYouQuery>['staleTime'],
  (...args: never) => unknown
>

function staleTimeFor(
  data: ForYouPayload | undefined,
): ReturnType<StaleTimeFn> {
  const { staleTime } = forYouQuery(VIEWER)
  if (typeof staleTime !== 'function') {
    throw new Error('expected a per-entry resolver')
  }
  return staleTime({ state: { data } } as Parameters<StaleTimeFn>[0])
}

type SavedStaleTimeFn = Extract<
  ReturnType<typeof savedQuery>['staleTime'],
  (...args: never) => unknown
>

function savedStaleTimeFor(
  data: SavedPayload | undefined,
  viewerDid: string | null = VIEWER,
): ReturnType<SavedStaleTimeFn> {
  const { staleTime } = savedQuery(viewerDid)
  if (typeof staleTime !== 'function') {
    throw new Error('expected a per-entry resolver')
  }
  return staleTime({ state: { data } } as Parameters<SavedStaleTimeFn>[0])
}

describe('forYouQuery', () => {
  it('keys the entry by the viewer, so a logout cannot serve the wrong feed', () => {
    const alice = forYouQuery(VIEWER).queryKey
    const bob = forYouQuery('did:plc:bob').queryKey
    expect(alice).not.toEqual(bob)
    expect(alice).toEqual(['for-you', VIEWER])
    expect(forYouQuery(null).queryKey).toEqual(['for-you', ''])
  })

  it('holds a healthy answer long enough for the click after a hover to be free', () => {
    expect(staleTimeFor(payload)).toBeGreaterThan(0)
  })

  it('never holds on to a degraded answer, from either column', () => {
    expect(
      staleTimeFor({ ...payload, feed: { ...payload.feed, degraded: true } }),
    ).toBe(0)
    expect(
      staleTimeFor({
        ...payload,
        activity: { ...payload.activity, degraded: true },
      }),
    ).toBe(0)
    expect(staleTimeFor(undefined)).toBe(0)
  })

  it('never holds on to a feed missing its friend leg (VEN-1017)', () => {
    expect(
      staleTimeFor({
        ...payload,
        feed: { ...payload.feed, friendsDegraded: true },
      }),
    ).toBe(0)
  })

  it('never holds on to an answer that disagrees about who is looking', () => {
    expect(
      staleTimeFor({
        ...payload,
        feed: { ...payload.feed, signedIn: false, did: undefined },
      }),
    ).toBe(0)
    expect(
      staleTimeFor({
        ...payload,
        feed: { ...payload.feed, did: 'did:plc:bob' },
      }),
    ).toBe(0)
  })

  it('never re-reads on window focus', () => {
    expect(forYouQuery(VIEWER).refetchOnWindowFocus).toBe(false)
  })

  it('keeps the landing payload past the default five minutes (VEN-1069)', () => {
    expect(forYouQuery(VIEWER).gcTime).toBe(30 * 60_000)
  })

  it('answers the navigation that follows a preload from the preload fetch', async () => {
    let calls = 0
    const client = new QueryClient()
    const options = {
      ...forYouQuery(VIEWER),
      queryFn: () => {
        calls++
        return Promise.resolve(payload)
      },
    }
    await client.fetchQuery(options)
    await client.fetchQuery(options)
    expect(calls).toBe(1)
    expect(client.getQueryData(options.queryKey)).toEqual(payload)
  })
})

describe('forYouEarlierQuery', () => {
  const page: EarlierFeedPayload = {
    signedIn: true,
    did: VIEWER,
    items: [],
    nextCursor: null,
    claimedVenues: [],
    degraded: false,
  }

  function pagesOf(
    ...pages: EarlierFeedPayload[]
  ): InfiniteData<EarlierFeedPayload> {
    return {
      pages,
      pageParams: pages.map((_, i) => (i === 0 ? null : `c${i}`)),
    }
  }

  type EarlierStaleTimeFn = Extract<
    ReturnType<typeof forYouEarlierQuery>['staleTime'],
    (...args: never) => unknown
  >

  function earlierStaleTimeFor(
    data: InfiniteData<EarlierFeedPayload> | undefined,
  ): ReturnType<EarlierStaleTimeFn> {
    const { staleTime } = forYouEarlierQuery(VIEWER)
    if (typeof staleTime !== 'function') {
      throw new Error('expected a per-entry resolver')
    }
    return staleTime({ state: { data } } as Parameters<EarlierStaleTimeFn>[0])
  }

  it('keys the entry by the viewer, under the For You prefix', () => {
    expect(forYouEarlierQuery(VIEWER).queryKey).toEqual([
      'for-you',
      VIEWER,
      'earlier',
    ])
    expect(forYouEarlierQuery(VIEWER).queryKey).not.toEqual(
      forYouEarlierQuery('did:plc:bob').queryKey,
    )
  })

  it('holds a healthy walk and refuses a degraded or misattributed one', () => {
    expect(earlierStaleTimeFor(pagesOf(page))).toBeGreaterThan(0)
    expect(earlierStaleTimeFor(undefined)).toBe(0)
    expect(
      earlierStaleTimeFor(pagesOf(page, { ...page, degraded: true })),
    ).toBe(0)
    expect(
      earlierStaleTimeFor(
        pagesOf({ ...page, signedIn: false, did: undefined }),
      ),
    ).toBe(0)
    expect(earlierStaleTimeFor(pagesOf({ ...page, did: 'did:plc:bob' }))).toBe(
      0,
    )
  })

  it('never re-reads on window focus, and is retained like the landing payload', () => {
    expect(forYouEarlierQuery(VIEWER).refetchOnWindowFocus).toBe(false)
    expect(forYouEarlierQuery(VIEWER).gcTime).toBe(30 * 60_000)
  })

  it('is reached by invalidateCuratedFeeds, like the payload it continues', () => {
    const client = seededSession()
    client.setQueryData(forYouEarlierQuery(VIEWER).queryKey, pagesOf(page))
    invalidateCuratedFeeds(client)
    const entry = client
      .getQueryCache()
      .find({ queryKey: forYouEarlierQuery(VIEWER).queryKey })
    expect(entry?.state.isInvalidated).toBe(true)
  })

  it('a write trims the walk to its head, so the re-read is one page', () => {
    for (const write of [
      (client: QueryClient) => invalidateCuratedFeeds(client),
      (client: QueryClient) =>
        patchFollowedVenues(client, VIEWER, ['did:plc:somevenue'], true),
    ]) {
      const client = seededSession()
      const key = forYouEarlierQuery(VIEWER).queryKey
      client.setQueryData(key, pagesOf(page, page, page))
      write(client)
      const entry = client.getQueryCache().find({ queryKey: key })
      const data = entry?.state.data as
        InfiniteData<EarlierFeedPayload> | undefined
      expect(data?.pages).toHaveLength(1)
      expect(data?.pageParams).toEqual([null])
      expect(entry?.state.isInvalidated).toBe(true)
    }
  })

  it('walks the cursor chain: next page param is the last page’s cursor', () => {
    const options = forYouEarlierQuery(VIEWER)
    expect(options.initialPageParam).toBeNull()
    expect(
      options.getNextPageParam(
        { ...page, nextCursor: 'v1|1|1|2|x' },
        [page],
        null,
        [],
      ),
    ).toBe('v1|1|1|2|x')
    expect(options.getNextPageParam(page, [page], null, [])).toBeNull()
  })
})

describe('savedQuery', () => {
  it('keys the entry by the viewer, like the feed it sits beside', () => {
    expect(savedQuery(VIEWER).queryKey).toEqual(['saved', VIEWER])
    expect(savedQuery('did:plc:bob').queryKey).not.toEqual(
      savedQuery(VIEWER).queryKey,
    )
    expect(savedQuery(null).queryKey).toEqual(['saved', ''])
  })

  it('shares no prefix with the feeds it is invalidated beside', () => {
    expect(savedQuery(VIEWER).queryKey[0]).not.toBe(
      forYouQuery(VIEWER).queryKey[0],
    )
    expect(savedQuery(VIEWER).queryKey[0]).not.toBe(
      activityQuery(VIEWER).queryKey[0],
    )
  })

  it('holds a healthy answer, so a hover and the click after it are one read', () => {
    expect(savedStaleTimeFor(saved)).toBeGreaterThan(0)
  })

  it('never holds on to a degraded answer', () => {
    expect(savedStaleTimeFor({ ...saved, degraded: true })).toBe(0)
    expect(savedStaleTimeFor(undefined)).toBe(0)
  })

  it('never holds on to an answer that disagrees about who is looking', () => {
    expect(
      savedStaleTimeFor({ ...saved, signedIn: false, did: undefined }),
    ).toBe(0)
    expect(savedStaleTimeFor({ ...saved, did: 'did:plc:bob' })).toBe(0)
  })

  it('never re-reads on window focus', () => {
    expect(savedQuery(VIEWER).refetchOnWindowFocus).toBe(false)
  })
})

describe('invalidateCuratedFeeds', () => {
  it('reaches the saved list, which is exactly what a save changes', () => {
    const client = new QueryClient()
    const { queryKey } = savedQuery(VIEWER)
    client.setQueryData(queryKey, saved)
    expect(client.getQueryState(queryKey)?.isInvalidated).toBe(false)
    invalidateCuratedFeeds(client)
    expect(client.getQueryState(queryKey)?.isInvalidated).toBe(true)
  })

  it('reaches both feeds, since both are composed of the viewer saves and follows', () => {
    const client = new QueryClient()
    const forYou = forYouQuery(VIEWER).queryKey
    const activity = activityQuery(VIEWER).queryKey
    client.setQueryData(forYou, payload)
    client.setQueryData(activity, payload.activity)
    expect(client.getQueryState(forYou)?.isInvalidated).toBe(false)
    invalidateCuratedFeeds(client)
    expect(client.getQueryState(forYou)?.isInvalidated).toBe(true)
    expect(client.getQueryState(activity)?.isInvalidated).toBe(true)
  })

  it('invalidates by prefix, so it needs no viewer to be passed in', () => {
    const client = new QueryClient()
    client.setQueryData(forYouQuery(VIEWER).queryKey, payload)
    client.setQueryData(forYouQuery(null).queryKey, payload)
    invalidateCuratedFeeds(client)
    expect(
      client.getQueryState(forYouQuery(VIEWER).queryKey)?.isInvalidated,
    ).toBe(true)
    expect(
      client.getQueryState(forYouQuery(null).queryKey)?.isInvalidated,
    ).toBe(true)
  })

  it('survives a read that was already in flight when the write landed', async () => {
    const client = new QueryClient()
    const { queryKey } = activityQuery(VIEWER)
    client.setQueryData(queryKey, payload.activity)
    const inFlight = client.fetchQuery({
      queryKey,
      queryFn: () =>
        new Promise<ActivityPayload>((resolve) =>
          setTimeout(() => resolve(payload.activity), 20),
        ),
    })
    invalidateCuratedFeeds(client)
    await inFlight.catch(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(client.getQueryState(queryKey)?.isInvalidated).toBe(true)
  })

  it('does not reject the loader of a feed being read for the first time', () => {
    const client = new QueryClient()
    const inFlight = client.fetchQuery({
      queryKey: forYouQuery(VIEWER).queryKey,
      queryFn: () =>
        new Promise<ForYouPayload>((resolve) =>
          setTimeout(() => resolve(payload), 20),
        ),
    })
    invalidateCuratedFeeds(client)
    return expect(inFlight).resolves.toEqual(payload)
  })

  it('leaves the invalidated entry to be read through on the next navigation', async () => {
    let calls = 0
    const client = new QueryClient()
    const options = {
      ...savedQuery(VIEWER),
      queryFn: () => {
        calls++
        return Promise.resolve(saved)
      },
    }
    client.setQueryData(options.queryKey, saved)
    invalidateCuratedFeeds(client)
    expect(calls).toBe(0)
    await client.fetchQuery(options)
    expect(calls).toBe(1)
  })

  it('re-reads an unmounted For You entry in the background (VEN-1069)', async () => {
    let calls = 0
    const client = seededSession()
    const options = {
      ...forYouQuery(VIEWER),
      queryFn: () => {
        calls++
        return Promise.resolve(payload)
      },
    }
    await client.fetchQuery(options)
    expect(calls).toBe(1)
    invalidateCuratedFeeds(client)
    expect(calls).toBe(1)
    await settled()
    expect(calls).toBe(2)
    expect(client.getQueryState(options.queryKey)?.isInvalidated).toBe(false)
    await client.fetchQuery(options)
    expect(calls).toBe(2)
  })

  it('coalesces a burst of writes into one background read (VEN-1069)', async () => {
    let calls = 0
    const client = seededSession()
    const options = {
      ...forYouQuery(VIEWER),
      queryFn: () => {
        calls++
        return Promise.resolve(payload)
      },
    }
    await client.fetchQuery(options)
    invalidateCuratedFeeds(client)
    invalidateCuratedFeeds(client)
    patchFollowedVenues(client, VIEWER, ['did:plc:new'], true)
    await settled()
    expect(calls).toBe(2)
  })

  it('leaves filtered For You entries to read through on return (VEN-1069)', async () => {
    let calls = 0
    const client = seededSession()
    const options = {
      ...forYouFilteredQuery(VIEWER, { tag: ['jazz'] }),
      queryFn: () => {
        calls++
        return Promise.resolve(payload.feed)
      },
    }
    await client.fetchQuery(options)
    invalidateCuratedFeeds(client)
    await settled()
    expect(calls).toBe(1)
    expect(client.getQueryState(options.queryKey)?.isInvalidated).toBe(true)
  })

  it("leaves other viewers' entries and the signed-out one alone (VEN-1069)", async () => {
    let bobCalls = 0
    let anonCalls = 0
    const client = seededSession()
    const bob = {
      ...forYouQuery('did:plc:bob'),
      queryFn: () => {
        bobCalls++
        return Promise.resolve(payload)
      },
    }
    const anon = {
      ...forYouQuery(null),
      queryFn: () => {
        anonCalls++
        return Promise.resolve(payload)
      },
    }
    await client.fetchQuery(bob)
    await client.fetchQuery(anon)
    invalidateCuratedFeeds(client)
    await settled()
    expect(bobCalls).toBe(1)
    expect(anonCalls).toBe(1)
  })

  it('does not restart a For You read that has nothing to repaint (VEN-1069)', async () => {
    let calls = 0
    const client = seededSession()
    const options = {
      ...forYouQuery(VIEWER),
      retry: false,
      queryFn: () => {
        calls++
        return Promise.reject(new Error('store down'))
      },
    }
    await client.fetchQuery(options).catch(() => undefined)
    expect(calls).toBe(1)
    invalidateCuratedFeeds(client)
    await settled()
    expect(calls).toBe(1)
  })

  it('does not re-run a read whose last answer came back degraded (VEN-1069)', async () => {
    let calls = 0
    const client = seededSession()
    const options = {
      ...forYouQuery(VIEWER),
      queryFn: () => {
        calls++
        return Promise.resolve({
          ...payload,
          feed: { ...payload.feed, degraded: true },
        })
      },
    }
    await client.fetchQuery(options)
    expect(calls).toBe(1)
    invalidateCuratedFeeds(client)
    await settled()
    expect(calls).toBe(1)
  })

  it('does not re-read the feed the viewer is looking at', async () => {
    let calls = 0
    const client = seededSession()
    const options = {
      ...forYouQuery(VIEWER),
      queryFn: () => {
        calls++
        return Promise.resolve(payload)
      },
    }
    client.setQueryData(options.queryKey, payload)
    const observer = new QueryObserver(client, options)
    const unsubscribe = observer.subscribe(() => {})
    expect(calls).toBe(0)
    invalidateCuratedFeeds(client)
    await settled()
    expect(calls).toBe(0)
    unsubscribe()
  })
})

describe('patchFollowedVenues', () => {
  const discovery = {
    signedIn: true,
    packs: [],
    interestOptions: [],
    cityOptions: [],
    followedDids: ['did:plc:already'],
    prefs: null,
    degraded: false,
  }

  function seeded() {
    const queryClient = new QueryClient()
    queryClient.setQueryData(forYouQuery(VIEWER).queryKey, payload)
    queryClient.setQueryData(discoveryQuery(VIEWER).queryKey, discovery)
    return queryClient
  }

  it('reaches both cached payloads, not just the one that was clicked', () => {
    const queryClient = seeded()
    patchFollowedVenues(queryClient, VIEWER, ['did:plc:new'], true)
    expect(
      queryClient.getQueryData(forYouQuery(VIEWER).queryKey)?.feed.followedDids,
    ).toEqual(['did:plc:new'])
    expect(
      queryClient.getQueryData(discoveryQuery(VIEWER).queryKey)?.followedDids,
    ).toEqual(['did:plc:already', 'did:plc:new'])
  })

  it("reaches every filtered feed, and only the viewer's own", () => {
    const queryClient = seeded()
    const jazz = forYouFilteredQuery(VIEWER, { tag: ['jazz'] }).queryKey
    const punk = forYouFilteredQuery(VIEWER, { tag: ['punk'] }).queryKey
    const other = forYouFilteredQuery('did:plc:bob', { tag: ['jazz'] }).queryKey
    queryClient.setQueryData(jazz, payload.feed)
    queryClient.setQueryData(punk, payload.feed)
    queryClient.setQueryData(other, payload.feed)
    patchFollowedVenues(queryClient, VIEWER, ['did:plc:new'], true)
    expect(queryClient.getQueryData(jazz)?.followedDids).toEqual([
      'did:plc:new',
    ])
    expect(queryClient.getQueryData(punk)?.followedDids).toEqual([
      'did:plc:new',
    ])
    expect(queryClient.getQueryData(other)?.followedDids).toEqual([])
  })

  it('removes on unfollow, and is idempotent either way', () => {
    const queryClient = seeded()
    patchFollowedVenues(queryClient, VIEWER, ['did:plc:already'], false)
    patchFollowedVenues(queryClient, VIEWER, ['did:plc:already'], false)
    expect(
      queryClient.getQueryData(discoveryQuery(VIEWER).queryKey)?.followedDids,
    ).toEqual([])
    patchFollowedVenues(queryClient, VIEWER, ['did:plc:a', 'did:plc:a'], true)
    expect(
      queryClient.getQueryData(discoveryQuery(VIEWER).queryKey)?.followedDids,
    ).toEqual(['did:plc:a'])
  })

  it('leaves another viewer’s entries alone', () => {
    const queryClient = seeded()
    queryClient.setQueryData(discoveryQuery(null).queryKey, discovery)
    patchFollowedVenues(queryClient, VIEWER, ['did:plc:new'], true)
    expect(
      queryClient.getQueryData(discoveryQuery(null).queryKey)?.followedDids,
    ).toEqual(['did:plc:already'])
  })

  it('re-reads the mounted feed at once, so the new events show up', () => {
    let calls = 0
    const client = new QueryClient()
    const options = {
      ...forYouQuery(VIEWER),
      queryFn: () => {
        calls++
        return Promise.resolve(payload)
      },
    }
    client.setQueryData(options.queryKey, payload)
    const unsubscribe = new QueryObserver(client, options).subscribe(() => {})
    expect(calls).toBe(0)
    patchFollowedVenues(client, VIEWER, ['did:plc:new'], true)
    expect(calls).toBe(1)
    unsubscribe()
  })

  it('re-reads the filtered feed on screen too', () => {
    let calls = 0
    const client = new QueryClient()
    const options = {
      ...forYouFilteredQuery(VIEWER, { tag: ['jazz'] }),
      queryFn: () => {
        calls++
        return Promise.resolve(payload.feed)
      },
    }
    client.setQueryData(options.queryKey, payload.feed)
    const unsubscribe = new QueryObserver(client, options).subscribe(() => {})
    patchFollowedVenues(client, VIEWER, ['did:plc:new'], true)
    expect(calls).toBe(1)
    unsubscribe()
  })

  it('re-reads the unmounted feed in the background (VEN-1069)', async () => {
    let calls = 0
    const client = new QueryClient()
    const options = {
      ...forYouQuery(VIEWER),
      queryFn: () => {
        calls++
        return Promise.resolve(payload)
      },
    }
    await client.fetchQuery(options)
    client.setQueryData(activityQuery(VIEWER).queryKey, payload.activity)
    patchFollowedVenues(client, VIEWER, ['did:plc:new'], true)
    expect(
      client.getQueryState(activityQuery(VIEWER).queryKey)?.isInvalidated,
    ).toBe(true)
    await settled()
    expect(calls).toBe(2)
    expect(client.getQueryState(options.queryKey)?.isInvalidated).toBe(false)
  })

  it('replaces an unmounted read from before the follow with a fresh one', async () => {
    let calls = 0
    const stale: ForYouPayload = { ...payload, topics: ['pre-write'] }
    const client = new QueryClient()
    const { queryKey } = forYouQuery(VIEWER)
    client.setQueryData(queryKey, payload)
    const inFlight = client.fetchQuery({
      queryKey,
      queryFn: () => {
        calls++
        return calls === 1
          ? new Promise<ForYouPayload>((resolve) =>
              setTimeout(() => resolve(stale), FOR_YOU_REFETCH_DELAY_MS + 100),
            )
          : Promise.resolve(payload)
      },
    })
    patchFollowedVenues(client, VIEWER, ['did:plc:new'], true)
    await inFlight.catch(() => undefined)
    await settled()
    expect(calls).toBe(2)
    expect(client.getQueryData(queryKey)?.topics).toEqual([])
    expect(client.getQueryState(queryKey)?.isInvalidated).toBe(false)
  })

  it('does nothing to an entry that was never read, or for no dids', () => {
    const empty = new QueryClient()
    patchFollowedVenues(empty, VIEWER, ['did:plc:new'], true)
    expect(empty.getQueryData(discoveryQuery(VIEWER).queryKey)).toBeUndefined()
    const queryClient = seeded()
    patchFollowedVenues(queryClient, VIEWER, [], true)
    expect(
      queryClient.getQueryData(discoveryQuery(VIEWER).queryKey)?.followedDids,
    ).toEqual(['did:plc:already'])
  })
})

describe('follow suggestions after a follow write', () => {
  const suggestions = { suggestions: [], degraded: false }

  function mounted() {
    let calls = 0
    const client = new QueryClient()
    const options = {
      ...followSuggestionsQuery(null),
      queryFn: () => {
        calls++
        return Promise.resolve(suggestions)
      },
    }
    client.setQueryData(options.queryKey, suggestions)
    const unsubscribe = new QueryObserver(client, options).subscribe(() => {})
    return { client, unsubscribe, calls: () => calls, key: options.queryKey }
  }

  it('is left alone by a follow', () => {
    const { client, unsubscribe, calls, key } = mounted()
    patchFollowedVenues(client, VIEWER, ['did:plc:new'], true)
    expect(calls()).toBe(0)
    expect(client.getQueryState(key)?.isInvalidated).toBe(false)
    unsubscribe()
  })

  it('is left alone by an unfollow', () => {
    const { client, unsubscribe, calls, key } = mounted()
    patchFollowedVenues(client, VIEWER, ['did:plc:gone'], false)
    expect(calls()).toBe(0)
    expect(client.getQueryState(key)?.isInvalidated).toBe(false)
    unsubscribe()
  })

  it('is left alone by the venue and event page controls too', () => {
    const { client, unsubscribe, calls, key } = mounted()
    invalidateCuratedFeeds(client)
    expect(calls()).toBe(0)
    expect(client.getQueryState(key)?.isInvalidated).toBe(false)
    unsubscribe()
  })
})

describe('forYouFilteredQuery', () => {
  it('sits under forYouQuery so a curation write invalidates it too', async () => {
    const queryClient = new QueryClient()
    const { queryKey } = forYouFilteredQuery(VIEWER, { tag: ['jazz'] })
    queryClient.setQueryData(queryKey, payload.feed)
    invalidateCuratedFeeds(queryClient)
    expect(queryClient.getQueryState(queryKey)?.isInvalidated).toBe(true)
  })

  it('keys by viewer and by filters', () => {
    const key = (did: string, tag: string) =>
      forYouFilteredQuery(did, { tag: [tag] }).queryKey
    expect(key(VIEWER, 'jazz')).not.toEqual(key(VIEWER, 'punk'))
    expect(key(VIEWER, 'jazz')).not.toEqual(key('did:plc:bob', 'jazz'))
  })
})
