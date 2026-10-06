import { atUri, parseAtUri } from '#/lib/events/parse'
import { POST_COLLECTION } from '#/lib/posts/types'
import type { PostStats } from '#/lib/posts/appview'
import type { ActivityEntry, ActivityItem, ActivityKind } from './types'
import type { VenueEvent } from '#/lib/events/types'
import type { ActorProfile } from '#/lib/venues/types'

// One page of the feed, cut AFTER scoping (see resolveScopedActivity) so a
// network-wide burst can't starve a follower's page; small enough to
// hydrate in one MGET.
export const ACTIVITY_LIMIT = 80

// The viewer's follow graph, as the activity feed scopes by it (VEN-869):
// an entry stays when its event's publisher is a venue the viewer follows
// here, or its actor is someone they follow on Bluesky. The resolution
// seam (resolveScopedActivity) adds the viewer to actorDids — they follow
// themself — and signed-out viewers never reach this filter at all.
export type ActivityScope = {
  venueDids: ReadonlySet<string>
  actorDids: ReadonlySet<string>
}

// The feed shows what people are doing — going, interested, posting
// (VEN-869): a signed-in viewer's page narrows to their follow graph.
export function scopeActivity(
  entries: ActivityEntry[],
  scope: ActivityScope,
): ActivityEntry[] {
  return entries.filter((e) => {
    if (scope.actorDids.has(e.actor)) return true
    const ref = parseAtUri(e.uri)
    return ref !== null && scope.venueDids.has(ref.did)
  })
}

// Which family a kind belongs to decides its feed-dedup subject: rsvp kinds
// collapse per (event, actor) — a going→interested flip is one item — while
// posts dedup in their own family, so an actor's post never swallows their
// RSVP or vice versa. A Record so the compiler forces every new kind to
// pick a family here.
const ACTIVITY_FAMILY: Record<ActivityKind, 'rsvp' | 'post'> = {
  going: 'rsvp',
  interested: 'rsvp',
  posted: 'post',
}

// What makes two entries "the same news". Families collapse per (family,
// event, actor), so someone posting about an event they also RSVPed to is
// two items, never one swallowing the other.
function entrySubject(entry: ActivityEntry): string {
  return `${ACTIVITY_FAMILY[entry.kind]} ${entry.uri} ${entry.actor}`
}

// Hydrate log entries against the store's events. Entries whose event is
// missing are dropped, and only the newest entry per subject survives (see
// entrySubject) — duplicate rows would carry two independent save stars
// that could contradict each other. Entries arrive newest-first from
// loadSocialActivity. Posted entries additionally pick up their quoting
// post's appview stats when the caller resolved them.
export function joinActivity(
  entries: ActivityEntry[],
  events: VenueEvent[],
  savedUris: ReadonlySet<string>,
  actorProfiles?: ReadonlyMap<string, ActorProfile>,
  postStats?: ReadonlyMap<string, PostStats>,
): ActivityItem[] {
  const byUri = new Map(events.map((e) => [e.uri, e]))
  const seen = new Set<string>()
  const items: ActivityItem[] = []
  for (const entry of entries) {
    const subject = entrySubject(entry)
    if (seen.has(subject)) continue
    const event = byUri.get(entry.uri)
    if (!event) continue
    seen.add(subject)
    const ref = entryPostRef(entry)
    items.push({
      entry,
      event,
      saved: savedUris.has(entry.uri),
      actor: {
        did: entry.actor,
        profile: actorProfiles?.get(entry.actor) ?? null,
      },
      ...(ref ? { post: { ...ref, ...(postStats?.get(ref.uri) ?? {}) } } : {}),
    })
  }
  return items
}

// The actor DIDs a page of entries needs resolved, for one batched
// getProfiles round trip.
export function activityActorDids(entries: ActivityEntry[]): string[] {
  return [...new Set(entries.map((e) => e.actor))]
}

// The single site deciding "this entry has a quoting post": the join and
// the getPosts batch must agree, or an item's stats would be fetched but
// never attached (or vice versa).
function entryPostRef(
  entry: ActivityEntry,
): { uri: string; did: string; rkey: string } | null {
  if (entry.kind !== 'posted' || !entry.rkey) return null
  return {
    uri: atUri(entry.actor, POST_COLLECTION, entry.rkey),
    did: entry.actor,
    rkey: entry.rkey,
  }
}

// The post uris a page of entries needs counted, for one batched getPosts
// round trip alongside the profile resolution.
export function activityPostUris(entries: ActivityEntry[]): string[] {
  const uris = new Set<string>()
  for (const e of entries) {
    const ref = entryPostRef(e)
    if (ref) uris.add(ref.uri)
  }
  return [...uris]
}
