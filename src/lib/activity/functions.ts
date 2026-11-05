import { createServerFn } from '@tanstack/react-start'
import { getSession } from '#/lib/auth/session'
import { listSavedUris } from '#/lib/curation/curation'
import { ensureFresh } from '#/lib/events/jetstream'
import { loadCardEventsByUris, loadSocialActivity } from '#/lib/events/store'
import { fetchActorProfiles } from '#/lib/venues/appview'
import { fetchPostStats } from '#/lib/posts/appview'
import {
  ACTIVITY_LIMIT,
  activityActorDids,
  activityPostUris,
  joinActivity,
} from './feed'
import { resolveScopedActivity } from './scope'
import { degradedActivity } from './types'
import type { ActivityPayload } from './types'

// Standalone activity read for the /activity route. The For You page gets
// the same payload through fetchForYou, which shares one store read between
// the feed and the activity join.
export const fetchActivity = createServerFn({ method: 'GET' }).handler(
  async (): Promise<ActivityPayload> => {
    // Session restore can pay a redis read plus an OAuth token refresh; the
    // public store reads don't depend on it, so they must not wait for it.
    const sessionPromise = getSession().catch(() => null)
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
      const [savedList, scoped] = await Promise.all([
        // Saved stars are decoration; a failing bookmark walk must not
        // take the activity feed down with it.
        session ? listSavedUris(session).catch(() => []) : [],
        resolveScopedActivity(session, candidates, ACTIVITY_LIMIT),
      ])
      // A failed Bluesky follow walk means "friends unknown", and a page
      // missing friend items must say so rather than render as healthy —
      // nothing left to hydrate.
      if (scoped.degraded) {
        return degradedActivity(session !== null)
      }
      const { entries } = scoped
      // Actor identity and post counts are decoration with their own
      // degradation (both appview fetches resolve what they can); they ride
      // alongside the event hydration instead of serializing after it.
      // Friends get a card's name slots ahead of strangers (VEN-1017), so
      // the walk's result is read twice here: once to choose whose profile to
      // resolve, once to attach them.
      const priority = {
        ...(session ? { viewerDid: session.did } : {}),
        friendDids: new Set(scoped.friendDids),
      }
      const [events, actorProfiles, postStats] = await Promise.all([
        loadCardEventsByUris(entries.map((e) => e.uri)),
        fetchActorProfiles(activityActorDids(entries, priority)),
        fetchPostStats(activityPostUris(entries)),
      ])
      return {
        signedIn: session !== null,
        items: joinActivity(entries, events, {
          savedUris: new Set(savedList),
          priority,
          actorProfiles,
          postStats,
        }),
        degraded: false,
      }
    } catch {
      return degradedActivity((await sessionPromise) !== null)
    }
  },
)
