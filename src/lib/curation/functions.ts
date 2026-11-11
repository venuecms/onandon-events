import { createServerFn } from '@tanstack/react-start'
import {
  ACTIVITY_LIMIT,
  activityActorDids,
  friendActivityUris,
  joinActivity,
} from '#/lib/activity/feed'
import { resolveScopedActivity } from '#/lib/activity/scope'
import { fetchActorProfiles } from '#/lib/venues/appview'
import { getSession } from '#/lib/auth/session'
import { cache } from '#/lib/cache'
import { detach, isObject } from '#/lib/utils'
import { toEventFilters } from '#/lib/events/filter'
import { ensureFresh, freshSocialActivity } from '#/lib/events/jetstream'
import { lookupEvent } from '#/lib/events/lookup'
import { dedupeByUri, normalizePageRequest } from '#/lib/events/page'
import { cleanParam } from '#/lib/search'
import {
  loadCardEventsByDids,
  loadCardEventsByUris,
  loadCardEventsInScope,
  loadEarlierCardEventsInScope,
  loadModes,
  loadTagsInScope,
} from '#/lib/events/store'
import { loadFollowedPublishers } from '#/lib/graph/follows'
import { claimedVenueNames, isKnownVenue } from '#/lib/venues/presence'
import { degradedActivity } from '#/lib/activity/types'
import type { ActivityPayload } from '#/lib/activity/types'
import {
  listFollowedDids,
  listSavedBookmarks,
  listSavedUris,
  saveEvent,
  setVenueFollowed,
  unsaveEvent,
} from './curation'
import {
  UPCOMING_FEED_WINDOW_MS,
  claimCandidateDids,
  claimedForItems,
  composeFeed,
  keepInUpcomingFeed,
  savedCandidateUris,
} from './feed'
import { composeSaved } from './saved'
import type { FeedEvent } from './feed'
import type { CardEvent } from '#/lib/events/types'

// How many events the For You feed reads per followed venue, soonest first. An
// aggregator repo can hold thousands, and the payload's half of the feed is not
// paged — only the Earlier half is (fetchForYouEarlier), so since VEN-1103 this
// cap buys upcoming events alone instead of splitting itself with the past.
// Also the ceiling friendEventLimit scales down from. The per-repo read orders
// started events last (feedOrderSql), so a repo with more upcoming events than
// its limit loses the show it is running right now.
const FOLLOWED_VENUE_EVENT_CAP = 50

// The rows the friend-published leg may take across every publisher it reads
// (VEN-1086). It needs a budget where the venue leg does not: the viewer builds
// the venue list one pill at a time, where this list grows with the store's
// publisher population instead — and this payload is rendered unpaginated, so
// the rows the leg reads are rows the page ships.
//
// Same shape as the RSS route's venueEventLimit — full depth while the list is
// short, then each publisher read less deeply rather than some publisher not at
// all. The weaker guarantee belongs on the leg the viewer did not curate.
//
// A target, not a ceiling: never below one row per publisher, so a viewer who
// follows more publishers than this has rows overrun it rather than publishers
// drop out. MAX_EVENT_PUBLISHERS is what bounds that case.
const FRIEND_REPO_ROW_BUDGET = 300

// The publishers the venue leg is not already reading. Those it reads at the
// deeper FOLLOWED_VENUE_EVENT_CAP, so leaving them in would spend this leg's
// budget on rows dedupeByUri discards — and divide what is left among more
// publishers, reading the friend-only ones shallower to pay for it.
//
// The friend *reason* still covers them: composeFeed gets the whole set.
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

// How many matches a filtered For You feed reads, soonest first. Also not paged,
// and a filter over a whole feed needs no more than this to be useful.
const FILTERED_FEED_CAP = 200

// A ceiling on the tags one payload carries, not a display size: the rail pages
// through them with RAIL_TOPIC_PAGE, so every tag on the feed can be reached.
const FEED_TOPIC_LIMIT = 1000

export type SaveInput = { did: string; rkey: string; saved: boolean }
export type FollowInput = { did: string; following: boolean }

export function toSaveInput(data: unknown): SaveInput {
  if (!isObject(data)) throw new Error('invalid save input')
  const did = typeof data.did === 'string' ? data.did.trim() : ''
  const rkey = typeof data.rkey === 'string' ? data.rkey.trim() : ''
  if (!did || !rkey) throw new Error('did and rkey are required')
  if (typeof data.saved !== 'boolean') throw new Error('saved must be boolean')
  return { did, rkey, saved: data.saved }
}

export function toFollowInput(data: unknown): FollowInput {
  if (!isObject(data)) throw new Error('invalid follow input')
  const did = typeof data.did === 'string' ? data.did.trim() : ''
  if (!did) throw new Error('did is required')
  if (typeof data.following !== 'boolean') {
    throw new Error('following must be boolean')
  }
  return { did, following: data.following }
}

function toClaimedVenues(claimed: Map<string, string | null>): ClaimedVenue[] {
  return [...claimed].map(([did, name]) => ({ did, name }))
}

// Reading the viewer's curation of one event lives in fetchViewerEventState: it
// shares a session restore with the RSVP read, and the event page fetches both
// off the navigation's critical path (VEN-861).

export const submitSave = createServerFn({ method: 'POST' })
  .validator(toSaveInput)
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
  .validator(toFollowInput)
  .handler(async ({ data }): Promise<{ following: boolean }> => {
    const session = await getSession()
    if (!session) throw new Error('Sign in to follow venues')
    if (!data.following) {
      // Unfollow stays ungated so a publisher that aged out of the store can still
      // be unfollowed.
      await setVenueFollowed(session, data.did, false)
      return { following: false }
    }
    // Server fns are public endpoints: without this gate any string could be
    // written into the viewer's repo as a permanent follow record. The shared
    // predicate keeps followability and venue-page existence from diverging
    // (VEN-833) — a claimed presence counts before the first event lands.
    if (!(await isKnownVenue(data.did))) {
      throw new Error('Venue not found')
    }
    await setVenueFollowed(session, data.did, true)
    return { following: true }
  })

// One claimed publisher as the payloads carry it. `name` is null when the
// presence record carried none (a url or a description alone is a valid claim),
// which venueLine reads as "no line of its own, so no tick".
export type ClaimedVenue = { did: string; name: string | null }

export type SavedPayload = {
  signedIn: boolean
  // Viewer DID, for the /api/calendar.ics subscription URL and so the query cache
  // can tell whose list this is (see savedQuery).
  did?: string
  items: CardEvent[]
  unavailable: number
  /**
   * Whether the bookmark walk reached the end of the collection. False means this
   * is a prefix of the viewer's bookmarks, so neither `items` nor `unavailable` is
   * the whole story and the page has to stop claiming it is.
   */
  complete: boolean
  // The publishers among these that claimed a venue page, each with the name it
  // claimed under, so the agenda can draw the same verified tick the feed's cards
  // do (VEN-1032) — the name as well as the verdict, because the tick has to sit
  // beside a venue's name rather than a room's. Pairs rather than a Map, because
  // this crosses a serverFn boundary as JSON.
  claimedVenues: ClaimedVenue[]
  degraded: boolean
}

// The Saved page (VEN-1000): the events the viewer bookmarked, and nothing else.
// Deliberately not a slice of fetchForYou, which also walks the viewer's Bluesky
// follows and hits two appview endpoints for the activity column this page never
// renders. One collection walk and one point read is the whole of it.
export const fetchSaved = createServerFn({ method: 'GET' }).handler(
  async (): Promise<SavedPayload> => {
    let session: Awaited<ReturnType<typeof getSession>> | null = null
    // The same cold-store sweep every other read path runs. Started before the
    // session is known, because it does not depend on one: a restore can pay a KV
    // read plus an OAuth token refresh, and the store must not wait behind it.
    // detach is what makes that safe — the signed-out branch below returns without
    // awaiting this, and an unawaited rejection would otherwise be unhandled.
    const freshness = detach(ensureFresh())
    try {
      session = await getSession()
      // Nothing to read without a viewer, and the page says so rather than showing
      // an empty list that looks like an answer.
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
      // The store read depends on the sweep having landed, so it waits for both
      // that and the viewer's bookmark walk.
      //
      // listSavedBookmarks, not listSavedUris: this page reports on the whole
      // collection, and both of its claims are false on a prefix.
      const [, saved] = await Promise.all([
        freshness,
        listSavedBookmarks(session),
      ])
      const events = await loadCardEventsByUris(
        savedCandidateUris(saved.subjects),
      )
      const { items, unavailable } = composeSaved(events, saved.subjects)
      // One point read per distinct publisher on the page, degrading to "nobody is
      // claimed" on its own: a missing tick is a decoration, where `degraded` means
      // the saved list could not be loaded at all.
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
      // A flaky viewer PDS or store degrades the page in place, the way the feed
      // and the event page do, rather than replacing it with an error box the
      // viewer can do nothing about.
      //
      // `signedIn` here is the weaker claim "a session was restored before this
      // failed": when getSession itself threw, this handler never found out who was
      // looking, which is why the page reads `degraded` first.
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

export type FeedPayload = {
  signedIn: boolean
  // The Bluesky follow walk failed, so the feed is missing its friend leg
  // (VEN-1017). Separate from `degraded`, which means the feed has nothing at all:
  // this one still carries saved events and followed venues. See feedScopeNote.
  friendsDegraded: boolean
  // Viewer DID, for building the public /api/calendar.ics subscription URL.
  did?: string
  // The feed's upcoming half (keepInUpcomingFeed) when this payload is
  // fetchForYou's; the whole feed when it is fetchForYouFiltered's, whose
  // filter already caps what it reads (VEN-1103).
  items: FeedEvent[]
  // The repos the viewer follows (VEN-1032), already resolved for the feed
  // composition itself. The one consumer left since VEN-1055 took the cards' FOLLOW
  // pill off is DiscoveryRail, which subtracts it so the rail never offers a venue
  // the viewer already follows.
  followedDids: string[]
  // Of those repos, the ones that claimed their venue page, each with the name it
  // claimed under — what the verified tick means. Publishing into the index is not
  // a claim about who you are, so this is narrower than `knownVenueDids`.
  claimedVenues: ClaimedVenue[]
  degraded: boolean
}

export type ForYouPayload = {
  feed: FeedPayload
  activity: ActivityPayload
  // Options for the filter bar's mode picker: the index-wide set /events offers.
  // Empty if the read failed, which only hides that picker.
  modes: string[]
  // The most common tags across the viewer's whole feed, for the rail's cloud.
  // Read for themselves, because `feed.items` stops at each venue's soonest
  // events. Empty signed out or if the read failed, which only hides the cloud.
  topics: string[]
}

// Every read the For You pair can start before anything else resolves, started
// together so the TTFB pays the slowest of them rather than their sum (VEN-1047).
// The dependency graph, encoded here once for both fns:
//
//  - the session restore gates only the viewer-scoped walks, so it rides beside
//    the store reads;
//  - ensureFresh leads only its own chain: the cold-start sweep is what populates
//    the activity log, so loadSocialActivity queues behind it and nothing else;
//  - the bookmark and venue-follow walks need only the session, so they start the
//    moment it resolves — the follow walk is handed to resolveScopedActivity
//    through its deps seam, which would otherwise start it only after the activity
//    read landed too;
//  - scope resolution (shared with fetchActivity, VEN-869) needs the session and
//    the candidates, and owns the walk results from there.
//
// Everything eagerly started is detach()ed: a sibling's failure makes the caller's
// try throw before some of these are awaited, and an unawaited rejection must not
// escape as an unhandled one. Awaits still see the real outcome.
function startForYouReads() {
  const sessionPromise = getSession().catch(() => null)
  const candidatesPromise = freshSocialActivity()
  const savedPromise = detach(
    sessionPromise.then((s) => (s ? listSavedUris(s) : [])),
  )
  const followedPromise = detach(
    sessionPromise.then((s) => (s ? listFollowedDids(s) : [])),
  )
  // Which of the people the viewer follows on Bluesky have an event on
  // (VEN-1086) — the friend-published leg's whole input. Hoisted for the same
  // reason the venue walk is: started inside the resolver it would queue behind
  // the activity read instead of overlapping it. Rejects on failure rather than
  // answering empty, so resolveScopedActivity can tell the two apart.
  const friendPublishersPromise = detach(
    sessionPromise.then((s) => (s ? loadFollowedPublishers(s.did) : [])),
  )
  const scopedPromise = detach(
    Promise.all([candidatesPromise, sessionPromise]).then(([candidates, s]) =>
      // Only the two reads that were already started are overridden — those
      // promises stand in for the ones the resolver would otherwise start here.
      // The session gate is re-encoded above by necessity, and the two agree
      // because both are "no session, no read".
      resolveScopedActivity(s, candidates, ACTIVITY_LIMIT, {
        listFollowedDids: () => followedPromise,
        loadFollowedPublishers: () => friendPublishersPromise,
      }),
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

// The For You page needs the personal feed and the activity column from one
// loader. A single server fn reads the store once and walks the viewer's bookmarks
// once, instead of two fns independently paying both.
export const fetchForYou = createServerFn({ method: 'GET' }).handler(
  async (): Promise<ForYouPayload> => {
    const {
      sessionPromise,
      savedPromise,
      scopedPromise,
      friendPublishersPromise,
      publishersFailedPromise,
    } = startForYouReads()
    let session: Awaited<ReturnType<typeof getSession>> | null = null
    try {
      // Scope resolution is shared with fetchActivity (VEN-869): the column shows
      // what people the viewer cares about are doing, network-wide only when signed
      // out. It owns the venue-follow walk — returned as followedDids for the feed
      // below — and degrades alone when the Bluesky walk fails, so the feed column
      // keeps its independence from the third-party appview.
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
      // The events this page's friend activity is about (VEN-1017). Read off the
      // already-scoped entries: no extra walk and no extra store read, since
      // loadCardEventsByUris below hydrates these uris for the column anyway.
      const friends = new Set(friendDids)
      const friendUris = friendActivityUris(entries, friends)
      // Whose names a crowded card prints, passed to the profile fetch and the join
      // as one value so they cannot disagree about who to resolve.
      const priority = {
        ...(session ? { viewerDid: session.did } : {}),
        friendDids: friends,
      }
      // Exactly the events these two columns can show, by point read: the activity
      // log's entries, the viewer's bookmarks, and the repos they follow.
      // composeFeed and joinActivity both narrow a candidate set, so a targeted
      // superset gives the same answer the whole index did — and for a signed-out
      // viewer that is just the activity entries. Deduped because the two reads
      // overlap by design, and composeFeed would otherwise emit two feed cards.
      const savedCandidates = savedCandidateUris(savedUris)
      // Both DID legs in one scope: venues followed here, and the publishers
      // among the people followed on Bluesky (VEN-1086). Both mean "events this
      // repo published", so the topic and claim reads need no notion of which
      // leg a DID came from.
      //
      // The topic read has no clock, where composeFeed admits a friend's event
      // only while unfinished, so a tag carried solely by a finished
      // friend-published event is offered as a chip that filters to nothing.
      // Pre-existing for friend activity, and bounded by the ingest horizon —
      // but newly reachable through a DID, where a followed venue's finished
      // events keep their unconditional `following` reason and so still have
      // cards behind their chips. Closing it means teaching the tag read a clock
      // it would then have to *not* apply to the venue leg.
      const feedScope = {
        dids: [...new Set([...followedDids, ...friendPublisherDids])],
        uris: [...savedCandidates, ...friendUris],
      }
      // Whose presence records the verified ticks need (VEN-1032), derived from the
      // scope alone so the read can ride the gather below instead of serializing one
      // more store round trip (VEN-1069) — see claimCandidateDids. Awaited
      // server-side because the tick is markup the first paint has to be right
      // about: a card that renders unverified and sprouts a tick a round trip later
      // is worse than one that never had it.
      const claimCandidates = claimCandidateDids(feedScope)
      const friendOnlyDids = friendOnlyPublishers(
        friendPublisherDids,
        followedDids,
      )
      // One reading of the clock for the whole page: the per-repo read and the
      // composition's `unfinished` gate both answer "from now on", and two
      // separate readings could disagree about a show starting this second.
      const now = Date.now()
      // This payload's feed is the upcoming half only (VEN-1103): the past
      // events the per-repo reads used to carry are the paginated Earlier
      // read's (fetchForYouEarlier), so the floor keeps them from being read,
      // shipped and filtered straight back out here.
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
        // however old the log reaches — where the viewer's bookmarks take the
        // same floor as the per-repo reads: their past belongs to the Earlier
        // walk, so reading it here only feeds the filter below.
        loadCardEventsByUris(entries.map((e) => e.uri)),
        loadCardEventsByUris(savedCandidates, { sinceMs }),
        loadCardEventsByDids(followedDids, FOLLOWED_VENUE_EVENT_CAP, now, {
          sinceMs,
        }),
        // The friend-published leg's own read, because the two legs carry
        // different bounds — see friendEventLimit. No floor: the friend legs
        // have no Earlier counterpart, so keepInUpcomingFeed admits their
        // past items while unfinished, and the floor would have dropped those
        // before the composition could.
        loadCardEventsByDids(
          friendOnlyDids,
          friendEventLimit(friendOnlyDids.length),
          now,
        ),
        // Actor identity for social entries; it resolves what it can and never
        // throws, so it rides the same gather.
        fetchActorProfiles(activityActorDids(entries, priority)),
        // Failure is not the feed's failure: a flaky presence mirror costs the
        // ticks, which are decoration, where `degraded` means the page could not
        // be loaded at all. (An empty candidate list never reaches the store.)
        claimedVenueNames(claimCandidates).catch(
          () => new Map<string, string | null>(),
        ),
        // Nothing renders the bar signed out, where this page is a hero.
        session
          ? cache({
              type: 'facetOptions',
              params: ['modes'],
              keep: (found) => found.length > 0,
              fetch: loadModes,
            }).catch(() => [])
          : [],
        session
          ? loadTagsInScope(feedScope, FEED_TOPIC_LIMIT).catch(() => [])
          : [],
      ])
      const events = dedupeByUri([
        ...byEntryUri,
        ...bySaved,
        ...byRepo,
        ...byFriend,
      ])
      // The window filter again after composition, not only in the reads: the
      // entry leg hydrates the activity column however far back the log
      // reaches, and joinActivity still needs those rows — only the feed must
      // not carry them. Items with a friends reason are exempt; see
      // keepInUpcomingFeed.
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
      // The superset invariant's backstop: if composeFeed ever grows a leg whose
      // publishers the scope does not name, their claims were never in the gather's
      // read and nothing fails — the cards would just quietly lose their ticks.
      // Never taken today (feed.test.ts pins the three current legs as covered); one
      // serial point read on the day it is, which is also the loudest available
      // prompt to extend claimCandidateDids.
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
      return {
        modes,
        topics,
        feed: {
          signedIn,
          did: session?.did,
          items,
          followedDids,
          claimedVenues: toClaimedVenues(claimed),
          // Friends unknown, so the feed is missing that leg while still carrying
          // the other two — the line describing it says so, where the activity
          // column's degraded panel is invisible below lg. Either walk failing
          // counts: `degraded` loses the events friends are going to,
          // `publishersFailed` the ones they are putting on.
          friendsDegraded: scoped.degraded || publishersFailed,
          degraded: false,
        },
        activity: scoped.degraded
          ? // Friends unknown (the Bluesky walk failed): the column says so
            // instead of rendering quietly narrowed. entries is empty then,
            // so the gather above hydrated nothing for it.
            degradedActivity(signedIn)
          : {
              signedIn,
              items: joinActivity(entries, events, { priority, actorProfiles }),
              degraded: false,
            },
      }
    } catch {
      // A flaky viewer PDS (or store) must degrade the page, not crash the route —
      // the event page treats the same failures as non-fatal.
      session ??= await sessionPromise
      const signedIn = session !== null
      return {
        modes: [],
        topics: [],
        // friendsDegraded false, not true: the feed has nothing at all here, and
        // `degraded` is what the page renders for that — a narrowing note under a
        // "couldn't be loaded" panel would report the smaller of two failures.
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

export type EarlierInput = { cursor?: string }

export function toEarlierInput(data: unknown): EarlierInput {
  if (data === undefined || data === null) return {}
  if (!isObject(data)) throw new Error('invalid earlier input')
  // cleanParam, like the other cursor validators (toEventsRequest,
  // toVenueEventsRequest): junk degrades to the first page.
  const cursor = cleanParam(data.cursor)
  return cursor === undefined ? {} : { cursor }
}

// One page of the feed's past half, as the Earlier section renders it.
export type EarlierFeedPayload = {
  signedIn: boolean
  did?: string
  items: FeedEvent[]
  // Where the next page resumes, null at the end of the walk. Carries the
  // first page's pinned clock (see FeedCursor), so one scroll session cannot
  // skip or repeat an event whose start passes mid-session.
  nextCursor: string | null
  claimedVenues: ClaimedVenue[]
  degraded: boolean
}

// The paginated past half of the For You feed (VEN-1103): the events the viewer
// saved or follows the venue of, started before now, most recent first.
// Separate from fetchForYou so the landing payload stops carrying every past
// event in the viewer's scope — this page is read under its own suspense
// boundary and walked on demand, and it needs only the viewer's own PDS walks
// where the main payload also pays two appview legs. Viewer-scoped, so never
// through cache() or cachePublicly().
export const fetchForYouEarlier = createServerFn({ method: 'GET' })
  .validator(toEarlierInput)
  .handler(async ({ data }): Promise<EarlierFeedPayload> => {
    let session: Awaited<ReturnType<typeof getSession>> | null = null
    // The same cold-store sweep every read path runs, started before the
    // session for the reason fetchSaved documents: detach keeps the signed-out
    // return from leaking an unhandled rejection.
    const freshness = detach(ensureFresh())
    try {
      session = await getSession()
      // No viewer, no feed to have a past half of. The route only mounts the
      // Earlier section signed in, so this is a contract, not a page state.
      if (!session) {
        return {
          signedIn: false,
          items: [],
          nextCursor: null,
          claimedVenues: [],
          degraded: false,
        }
      }
      // Re-walked per page, on purpose for now: the scope must reflect the
      // viewer's bookmarks and follows at the moment of the fetch (the cursor
      // pins the clock, not the scope), the cost equals one landing visit's,
      // and a page only fires on an explicit scroll — while trimEarlierWalk
      // keeps writes from multiplying it. If deep scrolling ever shows up in
      // the PDS logs, a per-viewer in-process memo (the follows.ts shape) is
      // the amortization to reach for.
      const [, savedUris, followedDids] = await Promise.all([
        freshness,
        listSavedUris(session),
        listFollowedDids(session),
      ])
      const scope = {
        dids: followedDids,
        uris: savedCandidateUris(savedUris),
      }
      // One clock for the whole scroll session: the first page pins Date.now()
      // into its cursor and every later page reads it back out.
      // normalizePageRequest, like the other paged endpoints, so a junk cursor
      // normalizes to the first page under one rule.
      const { resume, cursor, limit } = normalizePageRequest({
        cursor: data.cursor,
      })
      const nowMs = resume?.nowMs ?? Date.now()
      const page = await loadEarlierCardEventsInScope(
        scope,
        { cursor, limit },
        nowMs,
      )
      // composeFeed with no friend scope: the same saved/following reasons and
      // (did, rkey) dedupe as the main payload, over this page's events alone.
      // Its ascending re-sort is moot — the client sections the page by day and
      // orders the past bucket itself.
      const items = composeFeed(page.events, savedUris, followedDids)
      // After the composition and gated on it, like fetchForYouFiltered: a page
      // names at most a page's worth of publishers, and a missing tick is a
      // decoration where `degraded` means the page could not be read at all.
      const claimed = items.length
        ? await claimedVenueNames(items.map((i) => i.event.did)).catch(
            () => new Map<string, string | null>(),
          )
        : new Map<string, string | null>()
      return {
        signedIn: true,
        did: session.did,
        items,
        nextCursor: page.nextCursor,
        claimedVenues: toClaimedVenues(claimed),
        degraded: false,
      }
    } catch {
      // A flaky viewer PDS or store degrades the section in place rather than
      // throwing through the suspense boundary into the route's error
      // component, which would replace the whole landing page for a below-the-
      // fold section. nextCursor null, so a degraded page also ends the walk.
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

// The feed half of fetchForYou under a filter (the bar on `/`). The same three
// legs through composeFeed, so reasons and the friend rules can't differ, but the
// candidates are read by the filter in SQL: a card event carries no description,
// so a search can't be answered from the unfiltered payload. Viewer-scoped, so
// never through cache() or cachePublicly().
export const fetchForYouFiltered = createServerFn({ method: 'GET' })
  .validator(toEventFilters)
  .handler(async ({ data }): Promise<FeedPayload> => {
    // Same overlapped reads as fetchForYou — this fn runs on every filter
    // keystroke, so serial round trips here repeat per edit.
    const {
      sessionPromise,
      candidatesPromise,
      savedPromise,
      scopedPromise,
      friendPublishersPromise,
      publishersFailedPromise,
    } = startForYouReads()
    let session: Awaited<ReturnType<typeof getSession>> | null = null
    try {
      session = await sessionPromise
      if (!session) {
        // The signed-out answer carries no feed, but the freshness chain is still
        // awaited before responding: ensureFresh may have just stamped and started
        // the cold-store sweep, and a serverless response that returns first freezes
        // that sweep mid-flight behind a fresh stamp. Its failure also has to land in
        // the catch, so a down store reports `degraded` rather than a healthy empty
        // feed. (The loader redirects signed-out filtered views to /events.)
        await candidatesPromise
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
      const events = await loadCardEventsInScope(
        data,
        {
          // Both DID legs, as fetchForYou's feedScope documents: a filter over
          // the feed has to reach the friend-published events in it, or
          // searching would hide cards that clearing the box brings back.
          dids: [...new Set([...followedDids, ...friendPublisherDids])],
          uris: [...savedCandidateUris(savedUris), ...friendUris],
        },
        FILTERED_FEED_CAP,
        now,
      )
      const items = composeFeed(
        events,
        savedUris,
        followedDids,
        { activityUris: friendUris, publisherDids: friendPublisherDids },
        now,
      )
      // After the composition and gated on it, unlike fetchForYou's scope-superset
      // read: this fn runs per filter edit, and a presence read over the viewer's
      // whole follow list per keystroke would dwarf the serial round trip it saves.
      const claimed = items.length
        ? await claimedVenueNames(items.map((i) => i.event.did)).catch(
            () => new Map<string, string | null>(),
          )
        : new Map<string, string | null>()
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
