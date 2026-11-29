// Neither payload may carry a public cache policy: both read the session.

import {
  ACTIVITY_LIMIT,
  activityActorDids,
  cutActivityPage,
  joinActivity,
  scopeActivity,
} from './feed.ts'
import { resolveScopedActivity } from './scope.ts'
import { degradedActivity } from './types.ts'
import { listFollowedDids } from '../curation/curation.ts'
import { freshSocialActivity } from '../events/jetstream.ts'
import { loadCardEventsByUris } from '../events/store.ts'
import { cachedFollowedPublishers } from '../graph/follows.ts'
import { detach } from '../utils.ts'
import { fetchActorProfiles } from '../venues/appview.ts'
import type { ReadViewerSession } from '../auth/viewer.ts'
import type { AccountRef, ActivityPayload } from '@onandon/events-contracts'

export async function readActivity(
  getSession: ReadViewerSession,
): Promise<ActivityPayload> {
  // The public store reads must not wait on session restore (a possible token refresh).
  const sessionPromise = getSession().catch(() => null)
  try {
    // The cold-start sweep must finish before the log is read, or a fresh deploy
    // shows "no activity yet" beside a populated grid.
    const candidatesPromise = freshSocialActivity()
    const followedPromise = detach(
      sessionPromise.then((s) => (s ? listFollowedDids(s) : [])),
    )
    // Cached answer only: this column won't wait on the appview for name ordering.
    const publishersPromise = detach(
      sessionPromise.then((s) => (s ? cachedFollowedPublishers(s.did) : null)),
    )
    // The chain first: sessionPromise never rejects, but an unawaited chain
    // rejection would escape as unhandled.
    const candidates = await candidatesPromise
    const session = await sessionPromise
    // A venue-follow walk failure throws to the whole-payload degrade; a missing
    // followed-publishers answer only costs name ordering.
    const scoped = await resolveScopedActivity(
      session,
      candidates,
      ACTIVITY_LIMIT,
      {
        listFollowedDids: () => followedPromise,
        loadFollowedPublishers: () => publishersPromise,
      },
    )
    if (scoped.degraded) {
      return degradedActivity(session !== null)
    }
    const { entries } = scoped
    const priority = {
      ...(session ? { viewerDid: session.did } : {}),
      friendDids: new Set(scoped.friendDids),
    }
    const [events, actorProfiles] = await Promise.all([
      loadCardEventsByUris(entries.map((e) => e.uri)),
      fetchActorProfiles(activityActorDids(entries, priority)),
    ])
    return {
      signedIn: session !== null,
      items: joinActivity(entries, events, { priority, actorProfiles }),
      degraded: false,
    }
  } catch {
    return degradedActivity((await sessionPromise) !== null)
  }
}

// Scoped by publisher, not the viewer's graph: a viewer-scoped payload would
// show a signed-in viewer less than a signed-out one.
export async function readAccountActivity(
  getSession: ReadViewerSession,
  data: AccountRef,
): Promise<ActivityPayload> {
  const sessionPromise = getSession().catch(() => null)
  try {
    const candidatesPromise = freshSocialActivity()
    // Chain first: sessionPromise never rejects.
    const candidates = await candidatesPromise
    const session = await sessionPromise
    // Cut only after scoping, so a network-wide burst can't push this account out.
    const entries = cutActivityPage(
      scopeActivity(candidates, {
        venueDids: new Set([data.did]),
        actorDids: new Set<string>(),
      }),
      ACTIVITY_LIMIT,
    )
    const priority = session ? { viewerDid: session.did } : {}
    const [events, actorProfiles] = await Promise.all([
      loadCardEventsByUris(entries.map((e) => e.uri)),
      fetchActorProfiles(activityActorDids(entries, priority)),
    ])
    return {
      signedIn: session !== null,
      items: joinActivity(entries, events, { priority, actorProfiles }),
      degraded: false,
    }
  } catch {
    return degradedActivity((await sessionPromise) !== null)
  }
}
