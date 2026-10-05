import type { ActivityEntry, ActivityItem } from './types'
import type { VenueEvent } from '#/lib/events/types'
import type { ActorProfile } from '#/lib/venues/types'

// One page of the log; well under the store's retention so the feed never
// truncates mid-day, and small enough to hydrate in one MGET.
export const ACTIVITY_LIMIT = 80

// Hydrate log entries against the store's events. Entries whose event is
// missing are dropped, and only the newest entry per subject survives —
// an 'added' and an 'updated' row for the same event would be redundant
// and would carry two independent save stars that could contradict each
// other. The subject of a social entry is (event, actor), not the event
// alone: someone's RSVP is separate news from the venue's edit, but their
// going→interested flip is one item. Entries arrive newest-first from
// loadActivity.
export function joinActivity(
  entries: ActivityEntry[],
  events: VenueEvent[],
  savedUris: ReadonlySet<string>,
  actorProfiles?: ReadonlyMap<string, ActorProfile>,
): ActivityItem[] {
  const byUri = new Map(events.map((e) => [e.uri, e]))
  const seen = new Set<string>()
  const items: ActivityItem[] = []
  for (const entry of entries) {
    const subject = entry.actor ? `${entry.uri} ${entry.actor}` : entry.uri
    if (seen.has(subject)) continue
    const event = byUri.get(entry.uri)
    if (!event) continue
    seen.add(subject)
    items.push({
      entry,
      event,
      saved: savedUris.has(entry.uri),
      actor: entry.actor
        ? { did: entry.actor, profile: actorProfiles?.get(entry.actor) ?? null }
        : undefined,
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
