import { createServerFn } from '@tanstack/react-start'
import {
  earlierInputInputSchema,
  eventFiltersInputSchema,
  followInputInputSchema,
  saveInputInputSchema,
} from '@atoll/contracts'
import {
  ACTIVITY_LIMIT,
  activityActorDids,
  friendActivityUris,
  joinActivity,
} from '#/lib/activity/feed'
import { resolveScopedActivity } from '@atoll/core/activity/scope'
import { fetchActorProfiles } from '@atoll/core/venues/appview'
import { getSession } from '#/lib/auth/session'
import { cache } from '@atoll/core/cache'
import {
  captureServerLatency,
  createTimings,
  spanProperties,
} from '@atoll/core/analytics/latency'
import type { Timings } from '@atoll/core/analytics/latency'
import { filterProperties } from '#/lib/analytics/events'
import { detach } from '#/lib/utils'
import { ensureFresh, freshSocialActivity } from '@atoll/core/events/jetstream'
import { lookupEvent } from '@atoll/core/events/lookup'
import { dedupeByUri, normalizePageRequest } from '#/lib/events/page'
import {
  loadCardEventsByDids,
  loadCardEventsByUris,
  loadCardEventsInScope,
  loadEarlierCardEventsInScope,
  loadModes,
  loadTagsInScope,
} from '@atoll/core/events/store'
import { loadFollowedPublishers } from '@atoll/core/graph/follows'
import { claimedVenueNames, isKnownVenue } from '@atoll/core/venues/presence'
import { degradedActivity } from '#/lib/activity/types'
import {
  listFollowedDids,
  listSavedBookmarks,
  listSavedUris,
  saveEvent,
  setVenueFollowed,
  unsaveEvent,
} from '@atoll/core/curation/curation'
import {
  UPCOMING_FEED_WINDOW_MS,
  claimCandidateDids,
  claimedForItems,
  composeFeed,
  keepInUpcomingFeed,
  savedCandidateUris,
} from './feed'
import { composeSaved } from './saved'
import type {
  ClaimedVenue,
  EarlierFeedPayload,
  FeedPayload,
  ForYouPayload,
  SavedPayload,
} from '@atoll/contracts'

// The per-repo read orders started events last (feedOrderSql), so a repo with
// more upcoming events than its limit loses the show it is running right now.
const FOLLOWED_VENUE_EVENT_CAP = 50

// A target, not a ceiling: never below one row per publisher, so a viewer who
// follows more publishers than this has rows overrun it rather than publishers
// drop out. MAX_EVENT_PUBLISHERS bounds that case.
const FRIEND_REPO_ROW_BUDGET = 300

// The publishers the venue leg already reads, at the deeper cap, are left out:
// they would spend this budget on rows dedupeByUri discards. The friend
// *reason* still covers them — composeFeed gets the whole set.
export function friendOnlyPublishers(
  publisherDids: readonly string[],
  followedDids: readonly string[],
): string[] {
  const followed = new Set(followedDids)
  return publisherDids.filter((did) => !followed.has(did))
}

export function friendEventLimit(publishers: number): number {
  if (publishers <= 0) return FOLLOWED_VENUE_EVENT_CAP
  return Math.max(
    1,
    Math.min(
      FOLLOWED_VENUE_EVENT_CAP,
      Math.floor(FRIEND_REPO_ROW_BUDGET / publishers),
    ),
  )
}

// How many matches a filtered feed reads. Not paged, like the payload's own
// half, and a filter over a whole feed needs no more than this.
const FILTERED_FEED_CAP = 200

// A ceiling on the tags one payload carries, not a display size: the rail pages
// through them with RAIL_TOPIC_PAGE.
const FEED_TOPIC_LIMIT = 1000

export type { FollowInput, SaveInput } from '@atoll/contracts'

function toClaimedVenues(claimed: Map<string, string | null>): ClaimedVenue[] {
  return [...claimed].map(([did, name]) => ({ did, name }))
}

// Reported from both the answer and the degraded return: a feed that failed is
// the latency most worth seeing, and leaving it out would report only the
// requests that went well.
function reportLatency(
  event: string,
  timings: Timings,
  properties: Record<string, number | boolean | string>,
): void {
  captureServerLatency(event, {
    ...spanProperties(timings.spans()),
    ...properties,
    total_ms: Math.round(timings.totalMs()),
  })
}

export const submitSave = createServerFn({ method: 'POST' })
  .validator((data: unknown) => saveInputInputSchema.parse(data))
  .handler(async ({ data }): Promise<{ saved: boolean }> => {
    const session = await getSession()
    if (!session) throw new Error('Sign in to save events')
    if (!data.saved) {
      // No existence gate on unsave: the event may have aged out of the store,
      // and the bookmark must still be removable.
      await unsaveEvent(session, data.did, data.rkey)
      return { saved: false }
    }
    const event = await lookupEvent(data.did, data.rkey)
    if (!event) throw new Error('Event not found')
    await saveEvent(session, event.uri)
    return { saved: true }
  })

export const submitFollow = createServerFn({ method: 'POST' })
  .validator((data: unknown) => followInputInputSchema.parse(data))
  .handler(async ({ data }): Promise<{ following: boolean }> => {
    const session = await getSession()
    if (!session) throw new Error('Sign in to follow venues')
    if (!data.following) {
      // Unfollow stays ungated so a publisher that aged out can still be unfollowed.
      await setVenueFollowed(session, data.did, false)
      return { following: false }
    }
    // Server fns are public endpoints: without this gate any string could be
    // written into the viewer's repo as a permanent follow record.
    if (!(await isKnownVenue(data.did))) {
      throw new Error('Venue not found')
    }
    await setVenueFollowed(session, data.did, true)
    return { following: true }
  })

// `name` is null when the presence record carried none (a url alone is a valid
// claim), which venueLine reads as "no line of its own, so no tick".

// Deliberately not a slice of fetchForYou, which also walks the viewer's
// Bluesky follows and hits two appview endpoints for a column this page never
// renders.
export const fetchSaved = createServerFn({ method: 'GET' }).handler(
  async (): Promise<SavedPayload> => {
    let session: Awaited<ReturnType<typeof getSession>> | null = null
    // Started before the session is known, because it does not depend on one.
    // detach keeps the signed-out return below from leaking an unhandled
    // rejection.
    const freshness = detach(ensureFresh())
    try {
      session = await getSession()
      if (!session) {
        return {
          signedIn: false,
          items: [],
          unavailable: 0,
          complete: true,
          claimedVenues: [],
          degraded: false,
        }
      }
      // listSavedBookmarks, not listSavedUris: both of this page's claims are
      // false on a prefix of the collection.
      const [, saved] = await Promise.all([
        freshness,
        listSavedBookmarks(session),
      ])
      const events = await loadCardEventsByUris(
        savedCandidateUris(saved.subjects),
      )
      const { items, unavailable } = composeSaved(events, saved.subjects)
      // Degrades to "nobody is claimed" on its own: a missing tick is
      // decoration, where `degraded` means the saved list could not be loaded
      // at all.
      const claimed = items.length
        ? await claimedVenueNames(items.map((e) => e.did)).catch(
            () => new Map<string, string | null>(),
          )
        : new Map<string, string | null>()
      return {
        signedIn: true,
        did: session.did,
        items,
        unavailable,
        complete: saved.complete,
        claimedVenues: toClaimedVenues(claimed),
        degraded: false,
      }
    } catch {
      // `signedIn` here is the weaker claim "a session was restored before this
      // failed": when getSession threw, this handler never found out who was
      // looking.
      return {
        signedIn: session !== null,
        items: [],
        unavailable: 0,
        complete: false,
        claimedVenues: [],
        degraded: true,
      }
    }
  },
)

// Each leg is timed from its own start rather than from the gather, so a span
// is that leg's cost and not how long it waited for the session.
//
// Started together so the TTFB pays the slowest of these rather than their sum,
// and all detach()ed so a sibling's failure cannot escape as an unhandled
// rejection. Awaits still see the real outcome.
function startForYouReads(timings: Timings) {
  const sessionPromise = timings
    .track('session', getSession())
    .catch(() => null)
  const candidatesPromise = timings.track('activity', freshSocialActivity())
  const savedPromise = detach(
    sessionPromise.then((s) =>
      s ? timings.track('saved', listSavedUris(s)) : [],
    ),
  )
  const followedPromise = detach(
    sessionPromise.then((s) =>
      s ? timings.track('followed', listFollowedDids(s)) : [],
    ),
  )
  // Hoisted like the venue walk: started inside the resolver it would queue
  // behind the activity read. Rejects rather than answering empty, so
  // resolveScopedActivity can tell the two apart.
  const friendPublishersPromise = detach(
    sessionPromise.then((s) =>
      s
        ? timings.track('friend_publishers', loadFollowedPublishers(s.did))
        : [],
    ),
  )
  const scopedPromise = detach(
    Promise.all([candidatesPromise, sessionPromise]).then(([candidates, s]) =>
      timings.track(
        'scope',
        resolveScopedActivity(s, candidates, ACTIVITY_LIMIT, {
          listFollowedDids: () => followedPromise,
          loadFollowedPublishers: () => friendPublishersPromise,
        }),
      ),
    ),
  )
  // The rejection absorbed: a failed read costs this leg, not the page.
  const friendPublishersOrEmpty = detach(
    friendPublishersPromise.catch(() => [] as string[]),
  )
  // Reported separately from the scope resolution's own flag: these DIDs are
  // this leg's content, where the activity column only decorates with them.
  const publishersFailedPromise = detach(
    friendPublishersPromise.then(
      () => false,
      () => true,
    ),
  )
  return {
    sessionPromise,
    candidatesPromise,
    savedPromise,
    scopedPromise,
    friendPublishersPromise: friendPublishersOrEmpty,
    publishersFailedPromise,
  }
}

// One loader, so a single server fn reads the store once and walks the viewer's
// bookmarks once instead of two fns independently paying both.
export const fetchForYou = createServerFn({ method: 'GET' }).handler(
  async (): Promise<ForYouPayload> => {
    const timings = createTimings()
    const {
      sessionPromise,
      savedPromise,
      scopedPromise,
      friendPublishersPromise,
      publishersFailedPromise,
    } = startForYouReads(timings)
    let session: Awaited<ReturnType<typeof getSession>> | null = null
    try {
      // It owns the venue-follow walk — returned as followedDids — and degrades
      // alone when the Bluesky walk fails, so the feed keeps its independence
      // from it.
      const [
        savedUris,
        scoped,
        resolvedSession,
        friendPublisherDids,
        publishersFailed,
      ] = await Promise.all([
        savedPromise,
        scopedPromise,
        sessionPromise,
        friendPublishersPromise,
        publishersFailedPromise,
      ])
      session = resolvedSession
      const { followedDids, friendDids, entries } = scoped
      const signedIn = session !== null
      // Read off the already-scoped entries: loadCardEventsByUris below
      // hydrates these uris for the column anyway.
      const friends = new Set(friendDids)
      const friendUris = friendActivityUris(entries, friends)
      // Passed to the profile fetch and the join as one value so they cannot
      // disagree about who to resolve.
      const priority = {
        ...(session ? { viewerDid: session.did } : {}),
        friendDids: friends,
      }
      // composeFeed and joinActivity both narrow a candidate set, so a targeted
      // superset gives the same answer the whole index did. Deduped, since the
      // two reads overlap by design and composeFeed would emit two cards.
      const savedCandidates = savedCandidateUris(savedUris)
      // Both legs mean "events this repo published", so the topic and claim
      // reads need no notion of which leg a DID came from. The topic read has
      // no clock, where composeFeed admits a friend's event only while
      // unfinished, so a tag carried solely by a finished friend-published
      // event is offered as a chip that filters to nothing.
      const feedScope = {
        dids: [...new Set([...followedDids, ...friendPublisherDids])],
        uris: [...savedCandidates, ...friendUris],
      }
      // Awaited server-side because the tick is markup the first paint has to
      // be right about: a card that sprouts one a round trip later is worse
      // than one without.
      const claimCandidates = claimCandidateDids(feedScope)
      const friendOnlyDids = friendOnlyPublishers(
        friendPublisherDids,
        followedDids,
      )
      // One reading of the clock for the whole page, or two could disagree
      // about a show starting this second.
      const now = Date.now()
      // This payload's feed is the upcoming half only: the past belongs to the
      // paginated Earlier read, and the floor keeps it from being read and
      // shipped.
      const sinceMs = now - UPCOMING_FEED_WINDOW_MS
      const [
        byEntryUri,
        bySaved,
        byRepo,
        byFriend,
        actorProfiles,
        claimable,
        modes,
        topics,
      ] = await Promise.all([
        // The activity entries unbounded — joinActivity needs their rows
        // however old the log reaches — where the bookmarks take the same floor
        // as the per-repo reads.
        timings.track(
          'store_entries',
          loadCardEventsByUris(entries.map((e) => e.uri)),
        ),
        timings.track(
          'store_saved',
          loadCardEventsByUris(savedCandidates, { sinceMs }),
        ),
        timings.track(
          'store_repo',
          loadCardEventsByDids(followedDids, FOLLOWED_VENUE_EVENT_CAP, now, {
            sinceMs,
          }),
        ),
        // No floor: the friend legs have no Earlier counterpart, so
        // keepInUpcomingFeed admits their past items while unfinished and a
        // floor would pre-empt it.
        timings.track(
          'store_friend',
          loadCardEventsByDids(
            friendOnlyDids,
            friendEventLimit(friendOnlyDids.length),
            now,
          ),
        ),
        // Resolves what it can and never throws, so it rides the same gather.
        timings.track(
          'profiles',
          fetchActorProfiles(activityActorDids(entries, priority)),
        ),
        // A flaky presence mirror costs the ticks, which are decoration, where
        // `degraded` means the page could not be loaded at all.
        timings.track(
          'presence',
          claimedVenueNames(claimCandidates).catch(
            () => new Map<string, string | null>(),
          ),
        ),
        // Nothing renders the bar signed out, where this page is a hero.
        session
          ? timings.track(
              'modes',
              cache({
                type: 'facetOptions',
                params: ['modes'],
                keep: (found) => found.length > 0,
                fetch: loadModes,
              }).catch(() => []),
            )
          : [],
        session
          ? timings.track(
              'topics',
              loadTagsInScope(feedScope, FEED_TOPIC_LIMIT).catch(() => []),
            )
          : [],
      ])
      const events = dedupeByUri([
        ...byEntryUri,
        ...bySaved,
        ...byRepo,
        ...byFriend,
      ])
      // The window filter again after composition: the entry leg hydrates the
      // activity column however far back the log reaches, and only the feed
      // must not carry them.
      const items = signedIn
        ? composeFeed(
            events,
            savedUris,
            followedDids,
            { activityUris: friendUris, publisherDids: friendPublisherDids },
            now,
          ).filter((item) => keepInUpcomingFeed(item, now))
        : []
      const claimed = claimedForItems(claimable, items)
      // The superset invariant's backstop: a leg whose publishers the scope
      // does not name would quietly lose its ticks. Never taken today
      // (feed.test.ts pins the three current legs), and the loudest available
      // prompt to extend the candidates.
      const named = new Set(claimCandidates)
      const unnamed = [...new Set(items.map((i) => i.event.did))].filter(
        (did) => !named.has(did),
      )
      if (unnamed.length > 0) {
        const topUp = await claimedVenueNames(unnamed).catch(
          () => new Map<string, string | null>(),
        )
        for (const [did, name] of topUp) claimed.set(did, name)
      }
      reportLatency('for you feed served', timings, {
        signed_in: signedIn,
        degraded: false,
        friends_degraded: scoped.degraded || publishersFailed,
        item_count: items.length,
        followed_count: followedDids.length,
        saved_count: savedUris.length,
      })
      return {
        modes,
        topics,
        feed: {
          signedIn,
          did: session?.did,
          items,
          followedDids,
          claimedVenues: toClaimedVenues(claimed),
          // Either walk failing counts: `degraded` loses the events friends are
          // going to, `publishersFailed` the ones they are putting on.
          friendsDegraded: scoped.degraded || publishersFailed,
          degraded: false,
        },
        activity: scoped.degraded
          ? // Friends unknown: the column says so instead of rendering quietly narrowed.
            degradedActivity(signedIn)
          : {
              signedIn,
              items: joinActivity(entries, events, { priority, actorProfiles }),
              degraded: false,
            },
      }
    } catch {
      // A flaky viewer PDS or store degrades the page rather than crashing the route.
      session ??= await sessionPromise
      const signedIn = session !== null
      reportLatency('for you feed served', timings, {
        signed_in: signedIn,
        degraded: true,
        // The real value, unlike the payload's: a friend leg that failed is
        // often why this request degraded at all, and reporting false here
        // would hide exactly the correlation the metric is for.
        friends_degraded: await publishersFailedPromise,
        item_count: 0,
      })
      return {
        modes: [],
        topics: [],
        // friendsDegraded false, not true: the feed has nothing at all here,
        // and a narrowing note under a "couldn't be loaded" panel reports the
        // smaller failure.
        feed: {
          signedIn,
          did: session?.did,
          items: [],
          followedDids: [],
          claimedVenues: [],
          friendsDegraded: false,
          degraded: true,
        },
        activity: degradedActivity(signedIn),
      }
    }
  },
)

export type {
  ClaimedVenue,
  EarlierFeedPayload,
  EarlierInput,
  FeedPayload,
  ForYouPayload,
  SavedPayload,
} from '@atoll/contracts'

// Separate from fetchForYou so the landing payload stops carrying every past
// event in the viewer's scope. Viewer-scoped, so never through cache().
export const fetchForYouEarlier = createServerFn({ method: 'GET' })
  .validator((data: unknown) => earlierInputInputSchema.parse(data))
  .handler(async ({ data }): Promise<EarlierFeedPayload> => {
    const timings = createTimings()
    let session: Awaited<ReturnType<typeof getSession>> | null = null
    // Started before the session for the reason fetchSaved documents: detach
    // keeps the signed-out return from leaking an unhandled rejection.
    const freshness = detach(timings.track('freshness', ensureFresh()))
    try {
      session = await timings.track('session', getSession())
      // The route only mounts the Earlier section signed in, so this is a
      // contract rather than a page state.
      if (!session) {
        reportLatency('for you earlier served', timings, {
          signed_in: false,
          degraded: false,
          item_count: 0,
        })
        return {
          signedIn: false,
          items: [],
          nextCursor: null,
          claimedVenues: [],
          degraded: false,
        }
      }
      // Re-read per page on purpose: the scope must reflect the viewer's
      // bookmarks and follows at the moment of the fetch — the cursor pins the
      // clock, not the scope. These go through the viewer-list cache, so a
      // scroll costs the PDS walk only when nothing is stored for them.
      const [, savedUris, followedDids] = await Promise.all([
        freshness,
        timings.track('saved', listSavedUris(session)),
        timings.track('followed', listFollowedDids(session)),
      ])
      const scope = {
        dids: followedDids,
        uris: savedCandidateUris(savedUris),
      }
      // One clock for the whole scroll session: the first page pins Date.now()
      // into its cursor and every later page reads it back out.
      // normalizePageRequest, so a junk cursor normalizes to the first page
      // under the same rule as elsewhere.
      const { resume, cursor, limit } = normalizePageRequest({
        cursor: data.cursor,
      })
      const nowMs = resume?.nowMs ?? Date.now()
      const page = await timings.track(
        'store_earlier',
        loadEarlierCardEventsInScope(scope, { cursor, limit }, nowMs),
      )
      // Its ascending re-sort is moot — the client sections the page by day and
      // orders the past bucket itself.
      const items = composeFeed(page.events, savedUris, followedDids)
      // After the composition and gated on it: a page names at most a page's
      // worth of publishers, and a missing tick is a decoration.
      const claimed = items.length
        ? await timings.track(
            'presence',
            claimedVenueNames(items.map((i) => i.event.did)).catch(
              () => new Map<string, string | null>(),
            ),
          )
        : new Map<string, string | null>()
      reportLatency('for you earlier served', timings, {
        signed_in: true,
        degraded: false,
        item_count: items.length,
        first_page: cursor === undefined,
      })
      return {
        signedIn: true,
        did: session.did,
        items,
        nextCursor: page.nextCursor,
        claimedVenues: toClaimedVenues(claimed),
        degraded: false,
      }
    } catch {
      // Degrades the section in place rather than throwing through the suspense
      // boundary into the route's error component, which would replace the
      // whole landing page. nextCursor null, so a degraded page also ends the
      // walk.
      reportLatency('for you earlier served', timings, {
        signed_in: session !== null,
        degraded: true,
        item_count: 0,
      })
      return {
        signedIn: session !== null,
        did: session?.did,
        items: [],
        nextCursor: null,
        claimedVenues: [],
        degraded: true,
      }
    }
  })

// The candidates are read by the filter in SQL: a card event carries no
// description, so a search cannot be answered from the unfiltered payload.
// Viewer-scoped, so never through cache() or cachePublicly().
export const fetchForYouFiltered = createServerFn({ method: 'GET' })
  .validator((data: Record<string, unknown>) =>
    eventFiltersInputSchema.parse(data),
  )
  .handler(async ({ data }): Promise<FeedPayload> => {
    // Same overlapped reads as fetchForYou — this fn runs on every filter
    // keystroke, so serial round trips here repeat per edit.
    const timings = createTimings()
    const {
      sessionPromise,
      candidatesPromise,
      savedPromise,
      scopedPromise,
      friendPublishersPromise,
      publishersFailedPromise,
    } = startForYouReads(timings)
    let session: Awaited<ReturnType<typeof getSession>> | null = null
    try {
      session = await sessionPromise
      if (!session) {
        // The freshness chain is still awaited before responding: a serverless
        // response that returns first freezes the cold-store sweep mid-flight,
        // and a down store has to report `degraded` rather than a healthy empty
        // feed.
        await candidatesPromise
        reportLatency('for you filtered served', timings, {
          signed_in: false,
          degraded: false,
          friends_degraded: false,
          item_count: 0,
        })
        return {
          signedIn: false,
          items: [],
          followedDids: [],
          claimedVenues: [],
          friendsDegraded: false,
          degraded: false,
        }
      }
      const [savedUris, scoped, friendPublisherDids, publishersFailed] =
        await Promise.all([
          savedPromise,
          scopedPromise,
          friendPublishersPromise,
          publishersFailedPromise,
        ])
      const { followedDids, friendDids, entries } = scoped
      const friendUris = friendActivityUris(entries, friendDids)
      const now = Date.now()
      const events = await timings.track(
        'store_filtered',
        loadCardEventsInScope(
          data,
          {
            // Both DID legs: a filter over the feed has to reach the
            // friend-published events in it, or searching would hide cards that
            // clearing the box brings back.
            dids: [...new Set([...followedDids, ...friendPublisherDids])],
            uris: [...savedCandidateUris(savedUris), ...friendUris],
          },
          FILTERED_FEED_CAP,
          now,
        ),
      )
      const items = composeFeed(
        events,
        savedUris,
        followedDids,
        { activityUris: friendUris, publisherDids: friendPublisherDids },
        now,
      )
      // After the composition and gated on it, unlike fetchForYou's
      // scope-superset read: this fn runs per filter edit, and a presence read
      // over the whole follow list per keystroke would dwarf the serial round
      // trip it saves.
      const claimed = items.length
        ? await timings.track(
            'presence',
            claimedVenueNames(items.map((i) => i.event.did)).catch(
              () => new Map<string, string | null>(),
            ),
          )
        : new Map<string, string | null>()
      reportLatency('for you filtered served', timings, {
        signed_in: true,
        degraded: false,
        friends_degraded: scoped.degraded || publishersFailed,
        item_count: items.length,
        // The client's own count, not Object.keys: the schema fills every
        // filter key with undefined, so a key being present means nothing.
        filter_count: filterProperties(data).filter_count,
      })
      return {
        signedIn: true,
        did: session.did,
        items,
        followedDids,
        claimedVenues: toClaimedVenues(claimed),
        friendsDegraded: scoped.degraded || publishersFailed,
        degraded: false,
      }
    } catch {
      session ??= await sessionPromise
      reportLatency('for you filtered served', timings, {
        signed_in: session !== null,
        degraded: true,
        friends_degraded: await publishersFailedPromise,
        item_count: 0,
      })
      return {
        signedIn: session !== null,
        did: session?.did,
        items: [],
        followedDids: [],
        claimedVenues: [],
        friendsDegraded: false,
        degraded: true,
      }
    }
  })
