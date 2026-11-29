import { listFollowedDids } from '../curation/curation.ts'
import { fetchFollowedAmong } from '../graph/appview.ts'
import { loadFollowedPublishers } from '../graph/follows.ts'
import { parseAtUri } from '../events/parse.ts'
import { cutActivityPage, scopeActivity } from './feed.ts'
import type { AtprotoSession } from '../atproto/session.ts'
import type { ActivityEntry } from './types.ts'

// Injectable so fetchForYou can hand in a venue walk it already started.
export type ScopeDeps = Partial<{
  listFollowedDids: typeof listFollowedDids
  fetchFollowedAmong: typeof fetchFollowedAmong
  // Null for a caller that reads only a warm answer (see cachedFollowedPublishers).
  loadFollowedPublishers: (viewerDid: string) => Promise<string[] | null>
}>

export type ScopedActivity = {
  // Returned so fetchForYou never pays for a second walk.
  followedDids: string[]
  // Never includes the viewer. The union of getRelationships and the cached
  // followed-publishers set; drives name ordering, never admission.
  friendDids: string[]
  entries: ActivityEntry[]
  // The Bluesky follow walk failed: friend items may be missing.
  degraded: boolean
}

// A venue-follow walk failure throws (the For You feed needs it too); a
// Bluesky walk failure only degrades. The venue walk runs first so
// getRelationships is asked only about actors it didn't already keep.
export async function resolveScopedActivity(
  session: AtprotoSession | null,
  candidates: ActivityEntry[],
  limit: number,
  deps: ScopeDeps = {},
): Promise<ScopedActivity> {
  if (!session) {
    return {
      followedDids: [],
      friendDids: [],
      entries: cutActivityPage(candidates, limit),
      degraded: false,
    }
  }
  // Failure costs only the widening; the feed reports its own loss of these.
  const publishersPromise = (
    deps.loadFollowedPublishers ?? loadFollowedPublishers
  )(session.did).catch(() => null)
  const followedDids = await (deps.listFollowedDids ?? listFollowedDids)(
    session,
  )
  const venueDids = new Set(followedDids)
  const residualActors = new Set<string>()
  const pageActors = new Set<string>()
  for (const e of candidates) {
    if (e.actor === session.did) continue
    pageActors.add(e.actor)
    const ref = parseAtUri(e.uri)
    if (ref !== null && venueDids.has(ref.did)) continue
    residualActors.add(e.actor)
  }
  let followedAmong: Set<string>
  try {
    followedAmong = await (deps.fetchFollowedAmong ?? fetchFollowedAmong)(
      session.did,
      [...residualActors],
    )
  } catch {
    // Not awaiting the publishers: they cannot reject, and the result is discarded.
    return { followedDids, friendDids: [], entries: [], degraded: true }
  }
  const publishers = await publishersPromise
  // Admission is getRelationships alone: a stale cached set must not remove
  // entries while `degraded` stays false.
  const actorDids = new Set(followedAmong)
  // Read before the self-follow below, which is not a friendship.
  const friendDids = [...followedAmong]
  for (const did of publishers ?? []) {
    if (pageActors.has(did) && !followedAmong.has(did)) friendDids.push(did)
  }
  actorDids.add(session.did)
  const entries = cutActivityPage(
    scopeActivity(candidates, { venueDids, actorDids }),
    limit,
  )
  return { followedDids, friendDids, entries, degraded: false }
}
