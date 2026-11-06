import { createServerFn } from '@tanstack/react-start'
import { getSession } from '#/lib/auth/session'
import { listSavedUris } from '#/lib/curation/curation'
import { ensureFresh } from '#/lib/events/jetstream'
import { loadCardEventsByUris, loadSocialActivity } from '#/lib/events/store'
import { fetchActorProfiles } from '#/lib/venues/appview'
import { fetchPostStats } from '#/lib/posts/appview'
import { toVenueRef } from '#/lib/venues/functions'
import {
  ACTIVITY_LIMIT,
  activityActorDids,
  activityPostUris,
  cutActivityPage,
  joinActivity,
  scopeActivityToAccount,
} from './feed'
import { resolveScopedActivity } from './scope'
import { degradedActivity } from './types'
import type { ActivityNamePriority } from './feed'
import type { AtprotoSession } from '#/lib/auth/session'
import type { ActivityEntry, ActivityPayload } from './types'

// The viewer's saved stars, chained off the session read at the top of each
// handler so the walk — the viewer's whole bookmark collection off their PDS
// — overlaps the store reads and the scoping instead of queueing behind
// them; it is resolved inside the hydration Promise.all below. Decoration: a
// failing walk must not take the feed down, so it degrades to no stars.
// Never rejects, so the handlers' early returns can leave it dangling.
function savedUrisPromise(session: AtprotoSession | null): Promise<string[]> {
  return session ? listSavedUris(session).catch(() => []) : Promise.resolve([])
}

// Hydrate one scoped page of entries into the payload a column renders: the
// tail shared by the standalone activity reads here (fetchActivity and
// fetchVenueActivity), so a new decoration (post stats were one) lands on
// both at once instead of on whichever copy was edited. fetchForYou still
// interleaves the same join with its feed composition to share one store
// read between them — a change here has to visit it by hand.
// Actor identity and post counts are decoration with their own degradation
// (both appview fetches resolve what they can); they ride alongside the
// event hydration instead of serializing after it. The priority must be the
// same value the caller built the page around — joinActivity attaches only
// the names activityActorDids resolved, one value for both.
async function hydrateActivity(page: {
  entries: ActivityEntry[]
  signedIn: boolean
  savedList: Promise<string[]>
  priority: ActivityNamePriority
}): Promise<ActivityPayload> {
  const { entries, signedIn, savedList, priority } = page
  const [savedUris, events, actorProfiles, postStats] = await Promise.all([
    savedList,
    loadCardEventsByUris(entries.map((e) => e.uri)),
    fetchActorProfiles(activityActorDids(entries, priority)),
    fetchPostStats(activityPostUris(entries)),
  ])
  return {
    signedIn,
    items: joinActivity(entries, events, {
      savedUris: new Set(savedUris),
      priority,
      actorProfiles,
      postStats,
    }),
    degraded: false,
  }
}

// Standalone activity read for the /activity route. The For You page gets
// the same payload through fetchForYou, which shares one store read between
// the feed and the activity join.
export const fetchActivity = createServerFn({ method: 'GET' }).handler(
  async (): Promise<ActivityPayload> => {
    // Session restore can pay a redis read plus an OAuth token refresh; the
    // public store reads don't depend on it, so they must not wait for it.
    const sessionPromise = getSession().catch(() => null)
    // Chained, not awaited: the bookmark walk starts the moment the session
    // resolves and overlaps everything below.
    const savedList = sessionPromise.then(savedUrisPromise)
    try {
      // The cold-start sweep must complete before the log is read — racing
      // them would render a populated event grid beside a false
      // "no activity yet" on a fresh deploy. Point lookups after, never the
      // whole index, to hydrate ≤ACTIVITY_LIMIT entries.
      await ensureFresh()
      const candidates = await loadSocialActivity()
      const session = await sessionPromise
      // Scope resolution is shared with fetchForYou (VEN-869): what people
      // the viewer cares about are doing, network-wide only when signed
      // out. Its venue-follow walk decides what the feed contains, so its
      // failure throws through to the whole-payload degrade below.
      const scoped = await resolveScopedActivity(
        session,
        candidates,
        ACTIVITY_LIMIT,
      )
      // A failed Bluesky follow walk means "friends unknown", and a page
      // missing friend items must say so rather than render as healthy —
      // nothing left to hydrate.
      if (scoped.degraded) {
        return degradedActivity(session !== null)
      }
      // Friends get a card's name slots ahead of strangers (VEN-1017).
      const priority = {
        ...(session ? { viewerDid: session.did } : {}),
        friendDids: new Set(scoped.friendDids),
      }
      return await hydrateActivity({
        entries: scoped.entries,
        signedIn: session !== null,
        savedList,
        priority,
      })
    } catch {
      return degradedActivity((await sessionPromise) !== null)
    }
  },
)

// The event page's activity column (VEN-1037): what people are doing around
// one account's events, network-wide for everyone — the scope is the account
// (see scopeActivityToAccount), not the viewer's graph, so no follow walk
// runs here and a failed one can't degrade it. The session is read only for
// the viewer's saved stars and the signed-in copy, exactly as fetchActivity
// reads it for decoration. Uncached server-side, like fetchActivity: the
// signed-out payload is per account and could go through cache(), but the
// activity surfaces have so far priced freshness over the saved computation
// — revisit together if either shows up in production numbers.
export const fetchVenueActivity = createServerFn({ method: 'GET' })
  .validator(toVenueRef)
  .handler(async ({ data }): Promise<ActivityPayload> => {
    const sessionPromise = getSession().catch(() => null)
    const savedList = sessionPromise.then(savedUrisPromise)
    try {
      // Same ordering as fetchActivity: the cold-start sweep must complete
      // before the log is read, and hydration is point lookups after.
      await ensureFresh()
      const candidates = await loadSocialActivity()
      const entries = cutActivityPage(
        scopeActivityToAccount(candidates, data.did),
        ACTIVITY_LIMIT,
      )
      const session = await sessionPromise
      return await hydrateActivity({
        entries,
        signedIn: session !== null,
        savedList,
        // The viewer leads their own cards' name slots; no friendDids,
        // because nothing here resolved any (that is the Bluesky walk this
        // fn skips).
        priority: session ? { viewerDid: session.did } : {},
      })
    } catch {
      return degradedActivity((await sessionPromise) !== null)
    }
  })
