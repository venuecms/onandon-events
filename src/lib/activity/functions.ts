import { createServerFn } from '@tanstack/react-start'
import { getSession } from '#/lib/auth/session'
import { listSavedUris } from '#/lib/curation/curation'
import { ensureFresh } from '#/lib/events/jetstream'
import { loadActivity, loadEventsByUris } from '#/lib/events/store'
import { fetchActorProfiles } from '#/lib/venues/appview'
import { ACTIVITY_LIMIT, activityActorDids, joinActivity } from './feed'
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
      const entries = await loadActivity(ACTIVITY_LIMIT)
      // Actor identity for RSVP entries is decoration with its own
      // degradation (fetchActorProfiles resolves what it can); it rides
      // alongside the event hydration instead of serializing after it.
      const [events, actorProfiles, session] = await Promise.all([
        loadEventsByUris(entries.map((e) => e.uri)),
        fetchActorProfiles(activityActorDids(entries)),
        sessionPromise,
      ])
      // Saved stars are decoration; a failing PDS must not take the public
      // activity feed down with it.
      const savedList = session
        ? await listSavedUris(session).catch(() => [])
        : []
      return {
        signedIn: session !== null,
        items: joinActivity(entries, events, new Set(savedList), actorProfiles),
        degraded: false,
      }
    } catch {
      return {
        signedIn: (await sessionPromise) !== null,
        items: [],
        degraded: true,
      }
    }
  },
)
