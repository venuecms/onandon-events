import { atUri } from '#/lib/events/parse'
import { POST_COLLECTION } from '#/lib/posts/types'
import { ACTIVITY_FAMILY } from './types'
import type { PostStats } from '#/lib/posts/appview'
import type { ActivityEntry, ActivityItem } from './types'
import type { VenueEvent } from '#/lib/events/types'
import type { ActorProfile } from '#/lib/venues/types'

// One page of the log; well under the store's retention so the feed never
// truncates mid-day, and small enough to hydrate in one MGET.
export const ACTIVITY_LIMIT = 80

// What makes two entries "the same news" — see ACTIVITY_FAMILY, which every
// new kind must join explicitly. Actor-less families collapse per event;
// actor-bearing ones per (family, event, actor), so someone posting about
// an event they also RSVPed to is two items, never one swallowing the
// other, while their going→interested flip stays one.
function entrySubject(entry: ActivityEntry): string {
  const family = ACTIVITY_FAMILY[entry.kind]
  if (!entry.actor) return `${family} ${entry.uri}`
  return `${family} ${entry.uri} ${entry.actor}`
}

// Hydrate log entries against the store's events. Entries whose event is
// missing are dropped, and only the newest entry per subject survives (see
// entrySubject) — duplicate rows would carry two independent save stars
// that could contradict each other. Entries arrive newest-first from
// loadActivity. Posted entries additionally pick up their quoting post's
// appview stats when the caller resolved them.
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
      actor: entry.actor
        ? { did: entry.actor, profile: actorProfiles?.get(entry.actor) ?? null }
        : undefined,
      ...(ref ? { post: { ...ref, ...(postStats?.get(ref.uri) ?? {}) } } : {}),
    })
  }
  return items
}

// The actor DIDs a page of entries needs resolved, for one batched
// getProfiles round trip.
export function activityActorDids(entries: ActivityEntry[]): string[] {
  const dids = new Set<string>()
  for (const e of entries) {
    if (e.actor) dids.add(e.actor)
  }
  return [...dids]
}

// The single site deciding "this entry has a quoting post": the join and
// the getPosts batch must agree, or an item's stats would be fetched but
// never attached (or vice versa).
function entryPostRef(
  entry: ActivityEntry,
): { uri: string; did: string; rkey: string } | null {
  if (entry.kind !== 'posted' || !entry.actor || !entry.rkey) return null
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
