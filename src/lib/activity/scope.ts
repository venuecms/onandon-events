import '@tanstack/react-start/server-only'
import { listFollowedDids } from '#/lib/curation/curation'
import { fetchFollowedAmong } from '#/lib/graph/appview'
import { parseAtUri } from '#/lib/events/parse'
import { scopeActivity } from './feed'
import type { AtprotoSession } from '#/lib/auth/session'
import type { ActivityEntry } from './types'

// Injectable for tests; production callers take the defaults.
export type ScopeDeps = {
  listFollowedDids: typeof listFollowedDids
  fetchFollowedAmong: typeof fetchFollowedAmong
}

export type ScopedActivity = {
  // Venue DIDs from the viewer's follow records. Returned so fetchForYou,
  // which composes the feed from the same walk, never pays or races a
  // second one.
  followedDids: string[]
  // The scoped page, newest-first, cut to `limit` only after scoping: the
  // candidate set is the whole capacity-bounded social log, so a
  // network-wide RSVP burst can't push a follower's items out of a page
  // sized before filtering.
  entries: ActivityEntry[]
  // True when the Bluesky follow walk failed. Friend items may be missing,
  // so the activity column must render degraded — never a quietly narrowed
  // feed presented as healthy.
  degraded: boolean
}

// The one resolution of "what people the viewer cares about are doing"
// (VEN-869), shared by fetchActivity and fetchForYou so their scoping can't
// drift. A venue-follow walk failure throws through — the For You feed is
// built from it too, so the caller's whole-payload degrade is the right
// level — while a Bluesky walk failure degrades only this result.
//
// The venue walk runs first, deliberately serialized ahead of the Bluesky
// walk: entries already kept by a followed venue (or the viewer's own)
// never need a follow check, and on a page whose log is mostly followed
// venues that shrinks the getRelationships fan-out from the whole log's
// actors to a handful — the walk is uncached and rides every signed-in
// page view, so its request count is the feature's whole appview budget.
export async function resolveScopedActivity(
  session: AtprotoSession | null,
  candidates: ActivityEntry[],
  limit: number,
  deps: ScopeDeps = { listFollowedDids, fetchFollowedAmong },
): Promise<ScopedActivity> {
  // A signed-out viewer has no graph to scope by and sees people-activity
  // network-wide.
  if (!session) {
    return {
      followedDids: [],
      entries: candidates.slice(0, limit),
      degraded: false,
    }
  }
  const followedDids = await deps.listFollowedDids(session)
  const venueDids = new Set(followedDids)
  const residualActors = new Set<string>()
  for (const e of candidates) {
    if (e.actor === session.did) continue
    const ref = parseAtUri(e.uri)
    if (ref !== null && venueDids.has(ref.did)) continue
    residualActors.add(e.actor)
  }
  let actorDids: Set<string>
  try {
    actorDids = await deps.fetchFollowedAmong(session.did, [...residualActors])
  } catch {
    return { followedDids, entries: [], degraded: true }
  }
  // The viewer follows themself: everything they do is by definition from
  // someone they care about.
  actorDids.add(session.did)
  const entries = scopeActivity(candidates, { venueDids, actorDids }).slice(
    0,
    limit,
  )
  return { followedDids, entries, degraded: false }
}
