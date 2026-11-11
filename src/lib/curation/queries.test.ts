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
import type { SessionUser } from '#/lib/auth/app-session'
import type {
  EarlierFeedPayload,
  ForYouPayload,
  SavedPayload,
} from './functions'

const VIEWER = 'did:plc:alice'

// A cache whose session entry says VIEWER is looking, which is where
// invalidateCuratedFeeds learns whose landing feed to warm (VEN-1069).
function seededSession() {
  const client = new QueryClient()
  const user: SessionUser = { did: VIEWER, handle: 'alice.test' }
  client.setQueryData(sessionQuery().queryKey, user)
  return client
}

// Past the background warm-up's debounce, with margin.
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

// The query react-query hands the staleTime resolver, taken off the real
// option type so this can't drift from it; only `state.data` is read.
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
    // For You is the viewer's own saves and follows. A key without the viewer
    // would survive a logout in the same tab and hand the next person the
    // previous one's personal feed.
    const alice = forYouQuery(VIEWER).queryKey
    const bob = forYouQuery('did:plc:bob').queryKey
    expect(alice).not.toEqual(bob)
    expect(alice).toEqual(['for-you', VIEWER])
    // Signed out the page is a hero beside the public activity column, which
    // still has to be fetched.
    expect(forYouQuery(null).queryKey).toEqual(['for-you', ''])
  })

  it('holds a healthy answer long enough for the click after a hover to be free', () => {
    // "For You" is the landing page, so every hover over the nav used to
    // run this read and throw it away: the loader called the server fn
    // directly, so the click that followed re-paid all of it (VEN-860).
    expect(staleTimeFor(payload)).toBeGreaterThan(0)
  })

  it('never holds on to a degraded answer, from either column', () => {
    // Both halves render a "couldn't be loaded" panel with nothing to retry
    // it, so either one degrading has to leave the entry re-readable.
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
    // The feed renders, but its own line admits friend activity is missing
    // and nothing retries the walk inside the window. Asserted on its own
    // rather than through the activity half, so the refusal survives the two
    // flags ceasing to share a source.
    expect(
      staleTimeFor({
        ...payload,
        feed: { ...payload.feed, friendsDegraded: true },
      }),
    ).toBe(0)
  })

  it('never holds on to an answer that disagrees about who is looking', () => {
    // A transient session-restore failure makes fetchForYou answer as if the
    // viewer were signed out — an empty feed behind the "Sign in" hero, with
    // `degraded: false`. Cached under their key, the header would show them
    // signed in beside a page telling them to sign in, and the root loader
    // (staleTime Infinity) never changes the key to escape it. The loader used
    // to re-read on every navigation and recover by itself.
    expect(
      staleTimeFor({
        ...payload,
        feed: { ...payload.feed, signedIn: false, did: undefined },
      }),
    ).toBe(0)
    // And an answer for a *different* account, which is what an account
    // switched in another tab produces: same cookie jar, a root match that
    // never re-reads the session, so this read answers for whoever signed in
    // last. Under the stale key it would render one account's feed — and its
    // calendar subscription URL — under the other's handle.
    expect(
      staleTimeFor({
        ...payload,
        feed: { ...payload.feed, did: 'did:plc:bob' },
      }),
    ).toBe(0)
  })

  it('never re-reads on window focus', () => {
    // A tab parked on For You would otherwise re-pay the app's heaviest read
    // every time the viewer came back to it. See activityQuery for why that
    // holds even for the entries staleTime refuses to keep.
    expect(forYouQuery(VIEWER).refetchOnWindowFocus).toBe(false)
  })

  it('keeps the landing payload past the default five minutes (VEN-1069)', () => {
    // For You is the first page of every visit. Under the default gcTime the
    // entry is collected five minutes after the viewer leaves it, so coming
    // back to the app's front door paid its heaviest read behind a suspense
    // fallback. Held longer, a return paints the last feed at once while
    // staleTime's background re-read corrects it. The refusals above are
    // unaffected: an answer not worth keeping goes stale immediately, so
    // retention never extends how long a wrong answer is trusted — only how
    // long one can flash before the read that corrects it, which is the
    // route loader's documented trade.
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
    // The router's preload on hover, then the loader run on the click — both
    // through fetchQuery, which is what the loaders call.
    await client.fetchQuery(options)
    await client.fetchQuery(options)
    expect(calls).toBe(1)
    expect(client.getQueryData(options.queryKey)).toEqual(payload)
  })
})

// VEN-1103. The feed's past half, paged.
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
    // Under the prefix so invalidateCuratedFeeds reaches it — a save or follow
    // changes exactly what these pages are composed of — and by viewer for the
    // same reason as every entry here.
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
    // Any page degrading refuses the whole entry: the pages are one list, and
    // react-query refetches a stale infinite entry as a whole.
    expect(
      earlierStaleTimeFor(pagesOf(page, { ...page, degraded: true })),
    ).toBe(0)
    // The same disagreement refusals forYouQuery documents.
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
    // A stale infinite entry refetches every page it holds, in sequence, each
    // paying the walk's own PDS reads — so both write paths cut the entry back
    // to its first page before invalidating, and leave the invalidation mark
    // standing.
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

// VEN-1000. The Saved page's own entry rather than a selector over For You's:
// the two reads answer different questions at very different prices — this one
// is a bookmark walk plus a point read, where For You adds a Bluesky follow
// walk and two appview fetches for the column beside it.
describe('savedQuery', () => {
  it('keys the entry by the viewer, like the feed it sits beside', () => {
    // These are one account's bookmarks; an entry that outlived a logout in
    // the same tab would hand the next person the previous one's saved list.
    expect(savedQuery(VIEWER).queryKey).toEqual(['saved', VIEWER])
    expect(savedQuery('did:plc:bob').queryKey).not.toEqual(
      savedQuery(VIEWER).queryKey,
    )
    expect(savedQuery(null).queryKey).toEqual(['saved', ''])
  })

  it('shares no prefix with the feeds it is invalidated beside', () => {
    // invalidateCuratedFeeds walks prefixes: an entry nested under another
    // feed's key would be cancelled and re-read whenever that one was.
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
    // The page renders a "couldn't be loaded" panel whose only retry is a
    // refresh, so the entry has to stay re-readable.
    expect(savedStaleTimeFor({ ...saved, degraded: true })).toBe(0)
    expect(savedStaleTimeFor(undefined)).toBe(0)
  })

  it('never holds on to an answer that disagrees about who is looking', () => {
    // A degraded session restore answers signed-out under a signed-in key —
    // the sign-in prompt behind a header that says they are signed in, which
    // the root loader (staleTime Infinity) never changes the key to escape.
    expect(
      savedStaleTimeFor({ ...saved, signedIn: false, did: undefined }),
    ).toBe(0)
    // And an account switched in another tab: same cookie jar, so this read
    // answers for whoever signed in last. Under the stale key that is one
    // person's saved list — and their calendar subscription URL, which is
    // built from this DID — under the other's handle.
    expect(savedStaleTimeFor({ ...saved, did: 'did:plc:bob' })).toBe(0)
  })

  it('never re-reads on window focus', () => {
    // A tab parked here would otherwise re-walk the viewer's whole bookmark
    // collection on their PDS every time they came back to it.
    expect(savedQuery(VIEWER).refetchOnWindowFocus).toBe(false)
  })
})

describe('invalidateCuratedFeeds', () => {
  it('reaches the saved list, which is exactly what a save changes', () => {
    // The most direct case of all: unsaving an event from its page and then
    // opening Saved would otherwise show it still listed for the rest of the
    // window, with nothing left to correct it — refetchOnWindowFocus is off
    // on all three of these entries.
    const client = new QueryClient()
    const { queryKey } = savedQuery(VIEWER)
    client.setQueryData(queryKey, saved)
    expect(client.getQueryState(queryKey)?.isInvalidated).toBe(false)
    invalidateCuratedFeeds(client)
    expect(client.getQueryState(queryKey)?.isInvalidated).toBe(true)
  })

  it('reaches both feeds, since both are composed of the viewer saves and follows', () => {
    // Read-your-writes across a navigation. The activity feed is included
    // because resolveScopedActivity scopes it by the viewer's followed venue
    // DIDs, so a follow written here changes what that feed contains.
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
    // The save controls are rendered for whoever is signed in; making them
    // pass a DID would be one more way to invalidate the wrong entry.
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
    // The hazard the cancel exists for (VEN-845, same shape as
    // patchViewerEventState): the in-flight read resolves with the pre-write
    // payload and dispatches success, which clears the invalidation just set and
    // restamps the entry as fresh — so the write would be missing from this feed
    // for a whole window with nothing left to repair it.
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
    // The cancel only touches entries that hold something. query-core resolves a
    // reverted cancel *to* the previous data and rethrows when there is none, so
    // cancelling a first load would reject whatever awaits it: the route loader,
    // for a viewer who saves an event and clicks straight through to a feed they
    // hadn't opened yet. Neither feed route has an errorComponent.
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
    // The pairing the rest of the design rests on: invalidate without
    // refetching, and the loader's fetchQuery reads through on arrival.
    // ensureQueryData would hand back the pre-write payload instead and make
    // the invalidation decorative. (For You is the one exception — see the
    // background re-read tests below.)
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
    // The landing page is where every visit starts, so it alone does not get
    // the read-on-arrival treatment: a save or follow made elsewhere re-reads
    // its payload now, and the navigation back paints a fresh feed from cache
    // instead of waiting out the app's heaviest read.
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
    // Not immediate: one interaction can invalidate more than once (see the
    // debounce), so the dispatch rides a short delay.
    expect(calls).toBe(1)
    await settled()
    expect(calls).toBe(2)
    // Fresh again: the loader's next fetchQuery answers from cache.
    expect(client.getQueryState(options.queryKey)?.isInvalidated).toBe(false)
    await client.fetchQuery(options)
    expect(calls).toBe(2)
  })

  it('coalesces a burst of writes into one background read (VEN-1069)', async () => {
    // /welcome patches the follow list and invalidates the feeds in one
    // click; three rapid saves are the same shape. One warm-up read that
    // knows them all, not one per write.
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
    // One entry exists per filter the viewer has tried; re-reading each of
    // them per write would fan a single save out into a dozen feed reads.
    // Only the unfiltered landing payload is warmed.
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
    // Nothing clears the previous account's entry or the signed-out one on
    // logout — the per-viewer keys exist because of that — and fetchForYou
    // answers for whoever the cookie is now. Warming a foreign key would
    // burn the heaviest read on an answer staleTime refuses and park this
    // account's payload under the other key.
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
    // An entry holding no payload has nobody to paint for — the next arrival
    // suspends on the loader's own read either way — and it is where a read
    // that just *failed* sits, which a per-write background retry would
    // hammer.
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
    // fetchForYou does not reject on backend failure — it resolves a
    // degraded payload. During a store blip the PDS writes still confirm,
    // so without this guard every save would re-run the whole read against
    // the struggling backend to warm an entry the arrival reads through
    // regardless.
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
    // react-query's default here is refetchType 'active', which would make
    // starring three items in the activity column run three whole fetchForYou
    // reads — follow walk, appview fetches and all — while the viewer watches.
    // The repair belongs on the next mount instead — and the background
    // warm-up (VEN-1069) is for unmounted entries only, so it must not fire
    // here either.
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
    // A mounted route component, which is what makes the entry "active".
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
    // A venue can be offered in both places at once — the rail suggests busy
    // publishers, and a saved event from one of those puts a card for it in
    // the feed. Patching one leaves the other saying "Follow".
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
    // The keys are per-viewer precisely because nothing clears this cache on
    // sign-out; a write that ignored the key would re-create the leak.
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
    // The pill on /events, then the click over to For You: inside the 30s
    // window this entry would otherwise answer from before the follow — and
    // waiting for the arrival to read through put the app's heaviest read on
    // the landing page's paint. The activity entry is still only marked: its
    // route reads through on arrival as before.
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
    // The hazard the cancel exists for (VEN-845): a read that started before
    // the write resolves after it, dispatches success, and restamps the entry
    // as fresh while knowing nothing of the follow. Now that the entry is
    // re-read rather than left marked (VEN-1069), the cancel is what keeps
    // the stale read from outliving the debounce — the warm-up deliberately
    // joins an in-flight read rather than restarting it, so without the
    // cancel this pre-write read IS what it would join, and its answer
    // would stand for the whole window.
    let calls = 0
    const stale: ForYouPayload = { ...payload, topics: ['pre-write'] }
    const client = new QueryClient()
    const { queryKey } = forYouQuery(VIEWER)
    client.setQueryData(queryKey, payload)
    const inFlight = client.fetchQuery({
      queryKey,
      queryFn: () => {
        calls++
        // The first read is from before the follow and slow enough to
        // outlive the warm-up's debounce; the re-read answers at once.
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
    // The pre-write read was cancelled and a second, post-write read ran to
    // completion: the entry is fresh and holds the re-read's answer, not the
    // pre-write one's.
    expect(calls).toBe(2)
    expect(client.getQueryData(queryKey)?.topics).toEqual([])
    expect(client.getQueryState(queryKey)?.isInvalidated).toBe(false)
  })

  it('does nothing to an entry that was never read, or for no dids', () => {
    // A rail that has not fetched yet must not be given a payload made of
    // one follow.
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
  const suggestions = { signedIn: true, suggestions: [], degraded: false }

  function mounted(enabled = true) {
    let calls = 0
    const client = new QueryClient()
    const options = {
      ...followSuggestionsQuery(VIEWER, null),
      queryFn: () => {
        calls++
        return Promise.resolve(suggestions)
      },
      enabled,
    }
    client.setQueryData(options.queryKey, suggestions)
    const unsubscribe = new QueryObserver(client, options).subscribe(() => {})
    return { client, unsubscribe, calls: () => calls, key: options.queryKey }
  }

  it('re-reads at once on an unfollow', () => {
    const { client, unsubscribe, calls } = mounted()
    expect(calls()).toBe(0)
    patchFollowedVenues(client, VIEWER, ['did:plc:gone'], false)
    expect(calls()).toBe(1)
    unsubscribe()
  })

  it('only marks them stale on a follow, so the used row stays', () => {
    const { client, unsubscribe, calls, key } = mounted()
    patchFollowedVenues(client, VIEWER, ['did:plc:new'], true)
    expect(calls()).toBe(0)
    expect(client.getQueryState(key)?.isInvalidated).toBe(true)
    unsubscribe()
  })

  it('costs nothing where the rail is hidden', () => {
    const { client, unsubscribe, calls, key } = mounted(false)
    patchFollowedVenues(client, VIEWER, ['did:plc:gone'], false)
    expect(calls()).toBe(0)
    expect(client.getQueryState(key)?.isInvalidated).toBe(true)
    unsubscribe()
  })

  it('goes stale from the venue and event page controls too', () => {
    const { client, unsubscribe, calls, key } = mounted()
    invalidateCuratedFeeds(client)
    expect(calls()).toBe(0)
    expect(client.getQueryState(key)?.isInvalidated).toBe(true)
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
