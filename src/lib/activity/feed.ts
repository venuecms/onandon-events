import type { ActivityEntry, ActivityItem } from './types'
import type { VenueEvent } from '#/lib/events/types'

// One page of the log; well under the store's retention so the feed never
// truncates mid-day, and small enough to hydrate in one MGET.
export const ACTIVITY_LIMIT = 80

// Hydrate log entries against the store's events. Entries whose event is
// missing are dropped, and only the newest entry per event survives —
// an 'added' and an 'updated' row for the same event would be redundant
// and would carry two independent save stars that could contradict each
// other. Entries arrive newest-first from loadActivity.
export function joinActivity(
  entries: ActivityEntry[],
  events: VenueEvent[],
  savedUris: ReadonlySet<string>,
): ActivityItem[] {
  const byUri = new Map(events.map((e) => [e.uri, e]))
  const seen = new Set<string>()
  const items: ActivityItem[] = []
  for (const entry of entries) {
    if (seen.has(entry.uri)) continue
    const event = byUri.get(entry.uri)
    if (!event) continue
    seen.add(entry.uri)
    items.push({ entry, event, saved: savedUris.has(entry.uri) })
  }
  return items
}
