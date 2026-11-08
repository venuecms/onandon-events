import { createServerFn } from '@tanstack/react-start'
import {
  ACTIVITY_LIMIT,
  activityActorDids,
  friendActivityUris,
  joinActivity,
} from '#/lib/activity/feed'
import { resolveScopedActivity } from '#/lib/activity/scope'
import { fetchActorProfiles } from '#/lib/venues/appview'
import { getAuthKv } from '#/lib/auth/oauth'
import { getSession } from '#/lib/auth/session'
import { readDiscoveryPrefs } from '#/lib/onboarding/prefs'
import { cache } from '#/lib/cache'
import { detach, isObject } from '#/lib/utils'
import { toEventFilters } from '#/lib/events/filter'
import { ensureFresh, freshSocialActivity } from '#/lib/events/jetstream'
import { lookupEvent } from '#/lib/events/lookup'
import { dedupeByUri } from '#/lib/events/page'
import {
  loadArtistsInScope,
  loadCardEventsByDids,
  loadCardEventsByUris,
  loadCardEventsInScope,
  loadModes,
  loadTagsInScope,
} from '#/lib/events/store'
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
  claimCandidateDids,
  claimedForItems,
  composeFeed,
  savedCandidateUris,
} from './feed'
import { composeSaved } from './saved'
import type { DiscoveryPrefs } from '#/lib/onboarding/prefs'
import type { FeedEvent } from './feed'
import type { CardEvent } from '#/lib/events/types'

// How many events the For You feed reads per followed venue, soonest first. An
// aggregator repo can hold thousands, and the feed is not paged.
const FOLLOWED_VENUE_EVENT_CAP = 50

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

// Reading the viewer's curation of one event lives in
// fetchViewerEventState: it shares a session restore with the RSVP read, and
// the event page fetches both off the navigation's critical path (VEN-861).

export const submitSave = createServerFn({ method: 'POST' })
  .validator(toSaveInput)
  .handler(async ({ data }): Promise<{ saved: boolean }> => {
    const session = await getSession()
    if (!session) throw new Error('Sign in to save events')
    if (!data.saved) {
      // No existence gate on unsave: the event may have aged out of the
      // store, and the bookmark must still be removable.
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
      // Unfollow stays ungated so a publisher that aged out of the store can
      // still be unfollowed.
      await setVenueFollowed(session, data.did, false)
      return { following: false }
    }
    // Server fns are public endpoints: without this gate any string could be
    // written into the viewer's repo as a permanent follow record. The
    // shared predicate keeps followability and venue-page existence from
    // ever diverging (VEN-833): a claimed presence counts before the first
    // event lands.
    if (!(await isKnownVenue(data.did))) {
      throw new Error('Venue not found')
    }
    await setVenueFollowed(session, data.did, true)
    return { following: true }
  })

// One claimed publisher as the payloads carry it. `name` is null when the
// presence record carried none (a url or a description alone is a valid
// claim), which venueLine reads as "no line of its own, so no tick".
export type ClaimedVenue = { did: string; name: string | null }

export type SavedPayload = {
  signedIn: boolean
  // Viewer DID, both for the /api/calendar.ics subscription URL and so the
  // query cache can tell whose list this is (see savedQuery).
  did?: string
  items: CardEvent[]
  unavailable: number
  /**
   * Whether the bookmark walk reached the end of the collection. False means
   * this is a prefix of the viewer's bookmarks, so neither `items` nor
   * `unavailable` is the whole story and the page has to stop claiming it is.
   */
  complete: boolean
  // The publishers among these that claimed a venue page, each with the name
  // it claimed under, so the agenda can draw the same verified tick the
  // feed's cards do (VEN-1032). The name as well as the verdict because the
  // tick has to sit beside a venue's name rather than a room's — see
  // claimedVenueNames and venueLine. Pairs rather than a Map, because this
  // crosses a serverFn boundary as JSON.
  claimedVenues: ClaimedVenue[]
  degraded: boolean
}

// The Saved page (VEN-1000): the events the viewer bookmarked, and nothing
// else. Deliberately not a slice of fetchForYou, which answers the same
// question among others — that read also walks the viewer's Bluesky follows
// and hits two appview endpoints for the activity column beside the feed, and
// this page renders none of it. One collection walk on the viewer's PDS and
// one point read of the store is the whole of it.
export const fetchSaved = createServerFn({ method: 'GET' }).handler(
  async (): Promise<SavedPayload> => {
    let session: Awaited<ReturnType<typeof getSession>> | null = null
    // The same cold-store sweep every other read path runs — one meta read in
    // steady state, and on an empty store the only thing standing between this
    // page and telling a viewer with bookmarks that they have saved nothing.
    //
    // Started before the session is known, because it does not depend on one:
    // a session restore can pay a KV read plus an OAuth token refresh, and the
    // store must not wait behind it (the same ordering fetchForYou spells out).
    // detach is what makes that safe — the signed-out branch below returns
    // without awaiting this, and an unawaited rejection would otherwise be
    // unhandled (/api/calendar.ics does the same for the same reason).
    const freshness = detach(ensureFresh())
    try {
      session = await getSession()
      // Nothing to read without a viewer, and the page says so rather than
      // showing an empty list that looks like an answer.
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
      // The store read below depends on the sweep having landed, so it waits
      // for both that and the viewer's bookmark walk.
      //
      // listSavedBookmarks, not listSavedUris: this page reports on the
      // collection — "every event you've saved", plus a count of the ones it
      // could not resolve — and both claims are false on the prefix the page
      // cap leaves behind.
      const [, saved] = await Promise.all([
        freshness,
        listSavedBookmarks(session),
      ])
      const events = await loadCardEventsByUris(
        savedCandidateUris(saved.subjects),
      )
      const { items, unavailable } = composeSaved(events, saved.subjects)
      // One point read per distinct publisher on the page, degrading to
      // "nobody is claimed" on its own: a missing tick is a decoration, and
      // `degraded` here means the saved list could not be loaded at all.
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
      // A flaky viewer PDS or store degrades the page in place, the way the
      // feed and the event page do, rather than replacing it with an error
      // box the viewer can do nothing about.
      //
      // `signedIn` here is the weaker claim "a session was restored before
      // this failed", not "the viewer is signed out" — when getSession itself
      // is what threw, this handler never found out who was looking. The page
      // reads `degraded` first for exactly that reason: a viewer the header
      // shows as signed in must not be told to sign in because a KV read
      // blipped.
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
  // (VEN-1017). Separate from `degraded`, which means the feed has nothing
  // at all: this one still carries saved events and followed venues, and
  // only the line describing it has to own up. See feedScopeNote.
  friendsDegraded: boolean
  // Viewer DID, for building the public /api/calendar.ics subscription URL.
  did?: string
  items: FeedEvent[]
  // The repos the viewer follows (VEN-1032). Already resolved for the feed
  // composition itself — "venues you follow" is one of its three legs — so
  // this costs nothing but carrying it out. It drew each card's FOLLOW pill
  // until VEN-1055 took that off; the one consumer left is DiscoveryRail,
  // which subtracts it from its suggestions so the rail never offers a venue
  // the viewer already follows.
  followedDids: string[]
  // Of those repos, the ones that claimed their venue page, each with the
  // name it claimed under — what the verified tick means. See
  // claimedVenueNames: publishing into the index is not a claim about who
  // you are, so this is the narrower set and not `knownVenueDids`.
  claimedVenues: ClaimedVenue[]
  degraded: boolean
}

export type ForYouPayload = {
  feed: FeedPayload
  activity: ActivityPayload
  // Options for the filter bar's mode picker: the index-wide set, the same one
  // /events offers. Empty if the read failed, which only hides that picker.
  modes: string[]
  // The most common tags across the viewer's whole feed, for the rail's cloud.
  // Read for themselves, because `feed.items` stops at each venue's soonest
  // events. Empty signed out or if the read failed, which only hides the cloud.
  topics: string[]
  // The feed's artists, for the bar's picker. Same scope and ceiling as topics.
  artists: string[]
  // Discovery picks saved to the account, for the landing page's first-run
  // gate (VEN-1064): a signed-in viewer on a fresh device has empty
  // localStorage, and without the account half the gate would bounce them
  // back through /welcome. null signed out, never saved, or when the read
  // failed — the gate treats a null as "no account picks", so the failure
  // mode is one extra trip through setup, never a crashed feed.
  //
  // Existence only, not contents: the same prefs ride OnboardingPayload
  // with a different cache lifetime, and nothing invalidates this copy when
  // /welcome saves — the gate survives that staleness only because
  // markOnboarded()'s device flag short-circuits needsWelcome first. A
  // consumer that *renders* this copy needs the invalidation first.
  prefs: DiscoveryPrefs | null
}

// Every read the For You pair can start before anything else resolves,
// started together so the TTFB pays the slowest of them rather than their
// sum (VEN-1047). The dependency graph, encoded here once for both fns:
//
//  - the session restore (a redis read plus a possible OAuth token refresh)
//    gates only the viewer-scoped walks, so it rides beside the store reads;
//  - ensureFresh leads only its own chain: the cold-start sweep is what
//    populates the activity log a fresh deploy would otherwise read as
//    empty, so loadSocialActivity queues behind it and nothing else does;
//  - the bookmark walk and the venue-follow walk each need only the session,
//    so they start the moment it resolves — the follow walk is handed to
//    resolveScopedActivity through its deps seam, which otherwise would
//    start it only after the activity read landed too;
//  - scope resolution (shared with fetchActivity, VEN-869) needs the session
//    and the candidates, and owns the walk results from there.
//
// Everything eagerly started is detach()ed: a sibling's failure makes the
// caller's try throw before some of these are awaited, and an unawaited
// rejection must not escape as an unhandled one. Awaits still see the real
// outcome — a bookmark-walk or follow-walk failure degrades the page through
// the caller's catch exactly as it did when the reads were serial.
function startForYouReads() {
  const sessionPromise = getSession().catch(() => null)
  const candidatesPromise = freshSocialActivity()
  const savedPromise = detach(
    sessionPromise.then((s) => (s ? listSavedUris(s) : [])),
  )
  const followedPromise = detach(
    sessionPromise.then((s) => (s ? listFollowedDids(s) : [])),
  )
  const scopedPromise = detach(
    Promise.all([candidatesPromise, sessionPromise]).then(([candidates, s]) =>
      // Only the venue walk is overridden — the already-running promise
      // stands in for the walk the resolver would otherwise start here. The
      // session gate is re-encoded in followedPromise above by necessity
      // (the walk starts before the resolver that owns the gate runs); the
      // two agree because both are "no session, no walk".
      resolveScopedActivity(s, candidates, ACTIVITY_LIMIT, {
        listFollowedDids: () => followedPromise,
      }),
    ),
  )
  return { sessionPromise, candidatesPromise, savedPromise, scopedPromise }
}

// The For You page needs the personal feed and the activity column from one
// loader. A single server fn reads the store once and walks the viewer's
// bookmarks once, instead of two fns independently paying both.
export const fetchForYou = createServerFn({ method: 'GET' }).handler(
  async (): Promise<ForYouPayload> => {
    const { sessionPromise, savedPromise, scopedPromise } = startForYouReads()
    // The gate's account prefs (see ForYouPayload.prefs) need only the
    // session, so the KV read starts the moment the restore resolves and
    // overlaps the store reads instead of queuing behind them. It degrades
    // alone: a flaky KV answers null, never a failed feed.
    const prefsPromise: Promise<DiscoveryPrefs | null> = sessionPromise
      .then((session) =>
        session ? readDiscoveryPrefs(getAuthKv(), session.did) : null,
      )
      .catch(() => null)
    let session: Awaited<ReturnType<typeof getSession>> | null = null
    try {
      // Scope resolution is shared with fetchActivity (VEN-869): the column
      // shows what people the viewer cares about are doing, network-wide
      // only when signed out. It owns the venue-follow walk — returned as
      // followedDids for the feed below — and degrades alone when the
      // Bluesky walk fails, so the feed column keeps its independence from
      // the third-party appview.
      const [savedUris, scoped, resolvedSession] = await Promise.all([
        savedPromise,
        scopedPromise,
        sessionPromise,
      ])
      session = resolvedSession
      const { followedDids, friendDids, entries } = scoped
      const signedIn = session !== null
      // The events this page's friend activity is about (VEN-1017), so the
      // feed carries what friends are going to alongside saved events and
      // followed venues. Read off the already-scoped entries: no extra walk,
      // no extra store read — loadCardEventsByUris below hydrates these uris for
      // the activity column anyway.
      const friends = new Set(friendDids)
      const friendUris = friendActivityUris(entries, friends)
      // Whose names a crowded card prints, passed to the profile fetch and
      // the join as one value so they cannot disagree about who to resolve.
      const priority = {
        ...(session ? { viewerDid: session.did } : {}),
        friendDids: friends,
      }
      // Exactly the events these two columns can show, by point read: the
      // activity log's entries, the viewer's bookmarks, and the repos they
      // follow. composeFeed and joinActivity both narrow a candidate set, so
      // a targeted superset gives the same answer the whole index did — and
      // for a signed-out viewer that is just the activity entries, where the
      // old full load was pure waste.
      // Deduped because the two reads overlap by design — a saved event
      // published by a followed venue is in both — and composeFeed would
      // otherwise emit it as two feed cards.
      const savedCandidates = savedCandidateUris(savedUris)
      const feedScope = {
        dids: followedDids,
        uris: [...savedCandidates, ...friendUris],
      }
      // Whose presence records the verified ticks need (VEN-1032), derived
      // from the scope alone so the read can ride the gather below instead
      // of serializing one more store round trip after the events land
      // (VEN-1069) — see claimCandidateDids for why the scope already names
      // every publisher the composed feed can have. Awaited server-side
      // rather than left to the client, because the tick is markup the first
      // paint has to be right about: a card that renders unverified and
      // sprouts a tick a round trip later is worse than one that never had
      // it. Empty signed out, where the scope is empty by construction.
      const claimCandidates = claimCandidateDids(feedScope)
      const [
        byUri,
        byRepo,
        actorProfiles,
        claimable,
        modes,
        topics,
        artists,
        prefs,
      ] = await Promise.all([
        loadCardEventsByUris([
          ...entries.map((e) => e.uri),
          ...savedCandidates,
        ]),
        loadCardEventsByDids(
          followedDids,
          FOLLOWED_VENUE_EVENT_CAP,
          Date.now(),
        ),
        // Actor identity for social entries; it resolves what it can and
        // never throws, so it rides the same gather.
        fetchActorProfiles(activityActorDids(entries, priority)),
        // Failure is not the feed's failure: a flaky presence mirror means
        // the ticks are missing, which is a decoration, where `degraded`
        // means the page could not be loaded. So it degrades to "nobody is
        // claimed" rather than joining the catch below. (An empty candidate
        // list never reaches the store — getVenuePresences short-circuits.)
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
        session
          ? loadArtistsInScope(feedScope, FEED_TOPIC_LIMIT).catch(() => [])
          : [],
        prefsPromise,
      ])
      const events = dedupeByUri([...byUri, ...byRepo])
      const items = signedIn
        ? composeFeed(events, savedUris, followedDids, friendUris, Date.now())
        : []
      const claimed = claimedForItems(claimable, items)
      // The superset invariant's backstop: if composeFeed ever grows a leg
      // whose publishers the scope does not name, their claims were never in
      // the gather's read, and nothing above fails — the cards would just
      // quietly lose their ticks. Never taken today (feed.test.ts pins the
      // three current legs as covered); one serial point read on the day it
      // is, which is also the loudest available prompt to extend
      // claimCandidateDids.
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
        artists,
        prefs,
        feed: {
          signedIn,
          did: session?.did,
          items,
          followedDids,
          claimedVenues: toClaimedVenues(claimed),
          // Friends unknown, so the feed is missing that leg while still
          // carrying the other two — the line describing it says so, where
          // the activity column's degraded panel is invisible below lg.
          friendsDegraded: scoped.degraded,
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
      // A flaky viewer PDS (or store) must degrade the page, not crash the
      // route — the event page treats the same failures as non-fatal.
      session ??= await sessionPromise
      const signedIn = session !== null
      return {
        modes: [],
        topics: [],
        artists: [],
        prefs: null,
        // friendsDegraded false, not true: the feed has nothing at all here,
        // and `degraded` is what the page renders for that — a narrowing note
        // under a "couldn't be loaded" panel would be reporting the smaller
        // of two failures.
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

// The feed half of fetchForYou under a filter (the bar on `/`). The same three
// legs through composeFeed, so reasons and the friend rules can't differ, but the
// candidates are read by the filter in SQL: a card event carries no description,
// so a search can't be answered from the unfiltered payload.
//
// Viewer-scoped, so never through cache() or cachePublicly().
export const fetchForYouFiltered = createServerFn({ method: 'GET' })
  .validator(toEventFilters)
  .handler(async ({ data }): Promise<FeedPayload> => {
    // Same overlapped reads as fetchForYou — this fn runs on every filter
    // keystroke, so serial round trips here repeat per edit.
    const { sessionPromise, candidatesPromise, savedPromise, scopedPromise } =
      startForYouReads()
    let session: Awaited<ReturnType<typeof getSession>> | null = null
    try {
      session = await sessionPromise
      if (!session) {
        // The signed-out answer carries no feed, but the freshness chain is
        // still awaited before responding: ensureFresh may have just stamped
        // and started the cold-store sweep, and a serverless response that
        // returns first freezes the sweep mid-flight behind a fresh stamp —
        // leaving the store empty for the whole refresh window. Its failure
        // also has to land in the catch, so a down store reports `degraded`
        // instead of a healthy empty feed. (The loader redirects signed-out
        // filtered views to /events, so this path is rare.)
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
      const [savedUris, scoped] = await Promise.all([
        savedPromise,
        scopedPromise,
      ])
      const { followedDids, friendDids, entries } = scoped
      const friendUris = friendActivityUris(entries, friendDids)
      const now = Date.now()
      const events = await loadCardEventsInScope(
        data,
        {
          dids: followedDids,
          uris: [...savedCandidateUris(savedUris), ...friendUris],
        },
        FILTERED_FEED_CAP,
        now,
      )
      const items = composeFeed(
        events,
        savedUris,
        followedDids,
        friendUris,
        now,
      )
      // After the composition and gated on it, unlike fetchForYou's
      // scope-superset read: this fn runs per filter edit, and a presence
      // read over the viewer's whole follow list per keystroke would dwarf
      // the serial round trip it saves — which a filtered feed's usually
      // tiny (often empty) publisher set keeps cheap here.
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
        friendsDegraded: scoped.degraded,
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
