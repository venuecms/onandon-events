import { parseAtUri, startInstantMs } from '#/lib/events/parse'
import type { VenueEvent } from '#/lib/events/types'

export type FeedReason = 'saved' | 'following'

export type FeedEvent = {
  event: VenueEvent
  reasons: FeedReason[]
}

// Dids and rkeys cannot contain '/', so this join is unambiguous.
function refKey(did: string, rkey: string): string {
  return `${did}/${rkey}`
}

// Your feed = events the viewer saved ∪ events from venues they follow,
// intersected with what the store actually has. Saved bookmarks are matched
// by the subject's (did, rkey) — the identity the app addresses events by —
// so a bookmark written under another collection variant of the same record
// still counts. Non-at:// bookmark subjects (other apps' records) never
// match. Ordering follows the index route: ascending start instant with
// undated events last, saved winning ties so an explicitly chosen event
// never hides below a venue-feed one.
export function composeFeed(
  events: VenueEvent[],
  savedUris: Iterable<string>,
  followedDids: Iterable<string>,
): FeedEvent[] {
  const saved = new Set<string>()
  for (const uri of savedUris) {
    const ref = parseAtUri(uri)
    if (ref) saved.add(refKey(ref.did, ref.rkey))
  }
  const followed = new Set(followedDids)
  const picked: Array<FeedEvent & { startMs: number }> = []
  for (const event of events) {
    const reasons: FeedReason[] = []
    if (saved.has(refKey(event.did, event.rkey))) reasons.push('saved')
    if (followed.has(event.did)) reasons.push('following')
    if (reasons.length > 0) {
      picked.push({ event, reasons, startMs: startInstantMs(event.startsAt) })
    }
  }
  picked.sort((a, b) => {
    if (a.startMs !== b.startMs) return a.startMs - b.startMs
    const aSaved = a.reasons.includes('saved') ? 0 : 1
    const bSaved = b.reasons.includes('saved') ? 0 : 1
    return aSaved - bSaved
  })
  return picked.map(({ event, reasons }) => ({ event, reasons }))
}
