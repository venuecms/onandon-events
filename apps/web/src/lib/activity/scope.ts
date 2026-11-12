import '@tanstack/react-start/server-only'
import { listFollowedDids } from '#/lib/curation/curation'
import { fetchFollowedAmong } from '#/lib/graph/appview'
import { loadFollowedPublishers } from '#/lib/graph/follows'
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
  // Null for a caller that only reads a warm answer and will not pay the
  // appview batch for one — see cachedFollowedPublishers.
  loadFollowedPublishers: (viewerDid: string) => Promise<string[] | null>
}>

export type ScopedActivity = {
  // Venue DIDs from the viewer's follow records. Returned so fetchForYou,
  // which composes the feed from the same walk, never pays or races a
  // second one.
  followedDids: string[]
  // The actors on this page the viewer follows on Bluesky. The viewer is never
  // among them: they are in `actorDids` only because they follow themself.
  //
  // Resolved from two sources, unioned (VEN-1086): getRelationships, asked only
  // about the residual actors below, plus the followed-publishers set the feed
  // reads for its own leg. Neither is complete on its own — a friend who only
  // ever RSVPs at a followed venue still ranks as a stranger (VEN-1026) — and
  // the union only ever recognizes more people.
  //
  // The publishers leg is cached, so for its TTL after an unfollow a DID can
  // still take a name slot. It drives name ordering and the friends badge,
  // never which entries the column admits.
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
// The venue walk runs first, deliberately serialized ahead of the
// getRelationships walk: entries already kept by a followed venue (or the
// viewer's own) never need a follow check, and on a page whose log is mostly
// followed venues that shrinks the fan-out from the whole log's actors to a
// handful — that walk is uncached and rides every signed-in page view, so its
// request count is the feature's whole appview budget.
//
// The followed-publishers read depends on neither, so it starts alongside the
// venue walk: on a miss it has to overlap that PDS round trip rather than be
// added to it.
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
  // Failure costs the widening below and nothing else. The feed reports its own
  // loss of these DIDs from its own copy of this promise (startForYouReads):
  // they are that leg's content and only a decoration here.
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
    // Not awaiting the publishers: already `.catch`ed above, so they cannot
    // reject, and waiting out a cold read would delay a degraded answer for a
    // result that gets discarded.
    return { followedDids, friendDids: [], entries: [], degraded: true }
  }
  // Null means failed, or no warm answer for a caller that reads only those:
  // the widening is skipped either way.
  const publishers = await publishersPromise
  // What the column admits, deliberately the getRelationships answer alone:
  // sourcing admission from the cached set would let a failed or stale read
  // remove entries while `degraded` stayed false.
  const actorDids = new Set(followedAmong)
  // Who among them counts as a friend — the one thing the publishers set widens
  // (see friendDids). Read before the self-follow below, which is a scoping
  // device rather than a friendship.
  const friendDids = [...followedAmong]
  for (const did of publishers ?? []) {
    if (pageActors.has(did) && !followedAmong.has(did)) friendDids.push(did)
  }
  // The viewer follows themself: everything they do is by definition from
  // someone they care about.
  actorDids.add(session.did)
  const entries = cutActivityPage(
    scopeActivity(candidates, { venueDids, actorDids }),
    limit,
  )
  return { followedDids, friendDids, entries, degraded: false }
}
