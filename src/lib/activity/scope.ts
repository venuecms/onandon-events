import '@tanstack/react-start/server-only'
import { listFollowedDids } from '#/lib/curation/curation'
import { fetchFollowedAmong } from '#/lib/graph/appview'
import { parseAtUri } from '#/lib/events/parse'
import { cutActivityPage, scopeActivity } from './feed'
import type { AtprotoSession } from '#/lib/auth/session'
import type { ActivityEntry } from './types'

// Injectable: tests fake both, and fetchForYou overrides the venue walk
// alone to hand in one it started the moment the session resolved (the walk
// is a PDS round trip, and waiting for the activity read too would serialize
// the two network legs this seam lets it overlap).
export type ScopeDeps = Partial<{
  listFollowedDids: typeof listFollowedDids
  fetchFollowedAmong: typeof fetchFollowedAmong
}>

export type ScopedActivity = {
  // Venue DIDs from the viewer's follow records. Returned so fetchForYou,
  // which composes the feed from the same walk, never pays or races a
  // second one.
  followedDids: string[]
  // The actors on this page the viewer follows on Bluesky, which the For You
  // feed reads to surface the events they are going to (VEN-1017). The
  // viewer is never among them: they are in `actorDids` only because they
  // follow themself, and their own RSVP is not friend activity.
  //
  // "On this page" is the whole claim, and the limit is worth stating
  // plainly because it looks worse than it is.
  //
  // Friend-ness is resolved only for the residual actors below — an entry
  // already kept by a followed venue never pays a follow check — so a friend
  // who only ever RSVPs at venues the viewer follows is missing from this
  // set. On those cards they rank as a stranger for name slots, and their
  // events carry no friends badge.
  //
  // What that costs is bounded by the same condition that causes it: an
  // event a followed venue published is already in the feed under
  // `following`, and already in the activity column under venueDids. So the
  // gap is the badge and the name ordering on events the viewer would see
  // anyway — never a missing card. The events this leg *adds*, the ones no
  // followed venue published, are exactly the ones the walk does resolve.
  //
  // Closing it means asking getRelationships about every actor in the log on
  // every signed-in page view, which is the appview budget VEN-869 spent
  // this serialization to avoid. Filed as VEN-1026, and feed.test.ts pins
  // the current behaviour so it fails loudly when that lands.
  friendDids: string[]
  // The scoped page, newest-first, cut to `limit` cards only after scoping:
  // the candidate set is the whole capacity-bounded social log, so a
  // network-wide RSVP burst can't push a follower's items out of a page
  // sized before filtering — and cutActivityPage counts cards rather than
  // entries, so a burst on one event can't do it either.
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
  deps: ScopeDeps = {},
): Promise<ScopedActivity> {
  // A signed-out viewer has no graph to scope by and sees people-activity
  // network-wide.
  if (!session) {
    return {
      followedDids: [],
      friendDids: [],
      entries: cutActivityPage(candidates, limit),
      degraded: false,
    }
  }
  const followedDids = await (deps.listFollowedDids ?? listFollowedDids)(
    session,
  )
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
    actorDids = await (deps.fetchFollowedAmong ?? fetchFollowedAmong)(
      session.did,
      [...residualActors],
    )
  } catch {
    return { followedDids, friendDids: [], entries: [], degraded: true }
  }
  // Read before the self-follow below, which is a scoping device rather than
  // a friendship.
  const friendDids = [...actorDids]
  // The viewer follows themself: everything they do is by definition from
  // someone they care about.
  actorDids.add(session.did)
  const entries = cutActivityPage(
    scopeActivity(candidates, { venueDids, actorDids }),
    limit,
  )
  return { followedDids, friendDids, entries, degraded: false }
}
