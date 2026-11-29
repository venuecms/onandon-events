// Viewer-scoped payloads: none may pass through cache() or a public cache
// policy (apps/api's cache-policy.ts enforces it).

import {
  ACTIVITY_LIMIT,
  activityActorDids,
  friendActivityUris,
  joinActivity,
} from '../activity/feed.ts'
import { resolveScopedActivity } from '../activity/scope.ts'
import { degradedActivity } from '../activity/types.ts'
import { fetchActorProfiles } from '../venues/appview.ts'
import { cache } from '../cache.ts'
import {
  captureServerLatency,
  createTimings,
  spanProperties,
} from '../analytics/latency.ts'
import { activeFilterCount } from '../events/filter.ts'
import { detach } from '../utils.ts'
import { ensureFresh, freshSocialActivity } from '../events/jetstream.ts'
import { dedupeByUri, normalizePageRequest } from '../events/page.ts'
import {
  loadCardEventsByDids,
  loadCardEventsByUris,
  loadCardEventsInScope,
  loadEarlierCardEventsInScope,
  loadModes,
  loadTagsInScope,
} from '../events/store.ts'
import { loadFollowedPublishers } from '../graph/follows.ts'
import { claimedVenueNames } from '../venues/presence.ts'
import {
  listFollowedDids,
  listSavedBookmarks,
  listSavedUris,
} from './curation.ts'
import {
  UPCOMING_FEED_WINDOW_MS,
  claimCandidateDids,
  claimedForItems,
  composeFeed,
  keepInUpcomingFeed,
  savedCandidateUris,
} from './feed.ts'
import { composeSaved } from './saved.ts'
import type { AtprotoSession } from '../atproto/session.ts'
import type { ReadViewerSession } from '../auth/viewer.ts'
import type { Timings } from '../analytics/latency.ts'
import type {
  ClaimedVenue,
  EarlierFeedPayload,
  EarlierInput,
  EventFilters,
  FeedPayload,
  ForYouPayload,
  SavedPayload,
} from '@onandon/events-contracts'

// Per-repo reads order started events last, so a lower cap drops a show
// running right now.
const FOLLOWED_VENUE_EVENT_CAP = 50

// A target, not a ceiling: never below one row per publisher.
const FRIEND_REPO_ROW_BUDGET = 300

// Publishers the venue leg already reads are excluded; composeFeed still gets
// the whole set for the friend reason.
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

const FILTERED_FEED_CAP = 200

// A ceiling on the tags one payload carries, not a display size.
const FEED_TOPIC_LIMIT = 1000

function toClaimedVenues(claimed: Map<string, string | null>): ClaimedVenue[] {
  return [...claimed].map(([did, name]) => ({ did, name }))
}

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

export async function readSaved(
  getSession: ReadViewerSession,
): Promise<SavedPayload> {
  let session: AtprotoSession | null = null
  // detach keeps the signed-out return from leaking an unhandled rejection.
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
    // signedIn only means a session was restored before this failed.
    return {
      signedIn: session !== null,
      items: [],
      unavailable: 0,
      complete: false,
      claimedVenues: [],
      degraded: true,
    }
  }
}

// Started together and detach()ed, so a sibling's failure cannot escape as
// an unhandled rejection.
function startForYouReads(getSession: ReadViewerSession, timings: Timings) {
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
  // Rejects rather than answering empty, so resolveScopedActivity can tell the
  // two apart.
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
  const friendPublishersOrEmpty = detach(
    friendPublishersPromise.catch(() => [] as string[]),
  )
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

export async function readForYou(
  getSession: ReadViewerSession,
): Promise<ForYouPayload> {
  const timings = createTimings()
  const {
    sessionPromise,
    savedPromise,
    scopedPromise,
    friendPublishersPromise,
    publishersFailedPromise,
  } = startForYouReads(getSession, timings)
  let session: AtprotoSession | null = null
  try {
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
    const friends = new Set(friendDids)
    const friendUris = friendActivityUris(entries, friends)
    const priority = {
      ...(session ? { viewerDid: session.did } : {}),
      friendDids: friends,
    }
    // Deduped: the two reads overlap and composeFeed would emit two cards.
    const savedCandidates = savedCandidateUris(savedUris)
    // The topic read has no clock, so a tag carried only by a finished
    // friend-published event is offered as a chip that filters to nothing.
    const feedScope = {
      dids: [...new Set([...followedDids, ...friendPublisherDids])],
      uris: [...savedCandidates, ...friendUris],
    }
    const claimCandidates = claimCandidateDids(feedScope)
    const friendOnlyDids = friendOnlyPublishers(
      friendPublisherDids,
      followedDids,
    )
    // One clock reading per page, or two could disagree about a show starting now.
    const now = Date.now()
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
      // Unbounded: joinActivity needs entries however old the log reaches.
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
      // No floor: keepInUpcomingFeed admits past friend items while unfinished.
      timings.track(
        'store_friend',
        loadCardEventsByDids(
          friendOnlyDids,
          friendEventLimit(friendOnlyDids.length),
          now,
        ),
      ),
      timings.track(
        'profiles',
        fetchActorProfiles(activityActorDids(entries, priority)),
      ),
      timings.track(
        'presence',
        claimedVenueNames(claimCandidates).catch(
          () => new Map<string, string | null>(),
        ),
      ),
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
    // Re-filtered: the entry leg hydrates activity however far back the log goes.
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
    // Superset-invariant backstop: a leg whose publishers the scope does not name
    // would silently lose its ticks.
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
        friendsDegraded: scoped.degraded || publishersFailed,
        degraded: false,
      },
      activity: scoped.degraded
        ? degradedActivity(signedIn)
        : {
            signedIn,
            items: joinActivity(entries, events, { priority, actorProfiles }),
            degraded: false,
          },
    }
  } catch {
    session ??= await sessionPromise
    const signedIn = session !== null
    reportLatency('for you feed served', timings, {
      signed_in: signedIn,
      degraded: true,
      // The real value, unlike the payload's: a failed friend leg is often why the
      // request degraded.
      friends_degraded: await publishersFailedPromise,
      item_count: 0,
    })
    return {
      modes: [],
      topics: [],
      // false: a narrowing note under a "couldn't be loaded" panel would report the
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
}

export async function readForYouEarlier(
  getSession: ReadViewerSession,
  data: EarlierInput,
): Promise<EarlierFeedPayload> {
  const timings = createTimings()
  let session: AtprotoSession | null = null
  const freshness = detach(timings.track('freshness', ensureFresh()))
  try {
    session = await timings.track('session', getSession())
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
    // Re-read per page: the cursor pins the clock, not the scope.
    const [, savedUris, followedDids] = await Promise.all([
      freshness,
      timings.track('saved', listSavedUris(session)),
      timings.track('followed', listFollowedDids(session)),
    ])
    const scope = {
      dids: followedDids,
      uris: savedCandidateUris(savedUris),
    }
    // The first page pins Date.now() into its cursor; later pages read it back.
    const { resume, cursor, limit } = normalizePageRequest({
      cursor: data.cursor,
    })
    const nowMs = resume?.nowMs ?? Date.now()
    const page = await timings.track(
      'store_earlier',
      loadEarlierCardEventsInScope(scope, { cursor, limit }, nowMs),
    )
    const items = composeFeed(page.events, savedUris, followedDids)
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
    // Degrades in place: throwing would reach the route's error component and
    // replace the whole landing page.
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
}

// Filtered in SQL: a card event carries no description, so search cannot be
// answered from the unfiltered payload.
export async function readForYouFiltered(
  getSession: ReadViewerSession,
  data: EventFilters,
): Promise<FeedPayload> {
  const timings = createTimings()
  const {
    sessionPromise,
    candidatesPromise,
    savedPromise,
    scopedPromise,
    friendPublishersPromise,
    publishersFailedPromise,
  } = startForYouReads(getSession, timings)
  let session: AtprotoSession | null = null
  try {
    session = await sessionPromise
    if (!session) {
      // Awaited before responding: a serverless response sent first freezes the
      // cold-store sweep mid-flight.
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
          // Both DID legs, or searching would hide friend-published cards.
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
    // Gated on the composition: a presence read over the whole follow list per
    // keystroke would cost more than the round trip it saves.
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
      // Not Object.keys: the schema fills every filter key with undefined.
      filter_count: activeFilterCount(data),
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
}
