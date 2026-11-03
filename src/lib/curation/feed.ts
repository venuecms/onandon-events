import {
  atUri,
  eventCollections,
  parseAtUri,
  startInstantMs,
} from '#/lib/events/parse'
import type { VenueEvent } from '#/lib/events/types'

export type FeedReason = 'saved' | 'following'

export type FeedEvent = {
  event: VenueEvent
  reasons: FeedReason[]
}

// Dids and rkeys cannot contain '/', so this join is unambiguous.
export function refKey(did: string, rkey: string): string {
  return `${did}/${rkey}`
}

// The (did, rkey) identities a set of bookmark subjects refers to — the
// identity the app addresses events by, so a bookmark written against another
// collection variant of the same record still matches the stored event.
// Subjects that are not record references (another bookmark client's records,
// which share the collection) refer to no event and contribute nothing.
export function savedRefKeys(savedUris: Iterable<string>): Set<string> {
  const saved = new Set<string>()
  for (const uri of savedUris) {
    const ref = parseAtUri(uri)
    if (ref) saved.add(refKey(ref.did, ref.rkey))
  }
  return saved
}

// The store URIs a set of bookmark subjects could be indexed under, so the
// feed can point-read exactly its own candidates instead of scanning the
// index. composeFeed matches bookmarks by (did, rkey) and the collection is
// not recoverable from a subject alone, so each ingested collection gets a
// candidate — the same fan-out lookupEvent uses for a single event. Subjects
// that are not record references (another app's bookmarks) contribute
// nothing, exactly as they match nothing in composeFeed.
//
// Bounded by eventCollections(), which is the one behavioural difference from
// the whole-index scan this replaced: a bookmark of an event indexed under a
// collection this deployment no longer ingests resolves to no candidate, where
// the scan still matched it by (did, rkey). That needs JETSTREAM_COLLECTIONS
// to have been narrowed after ingestion, and such events stop being refreshed
// and age out of the store within the ingest horizon anyway — so the window is
// narrow and closing. The alternative, a per-repo read for every unresolved
// bookmark, would pull an aggregator's entire history on every load for a
// bookmark of a since-deleted event.
export function savedCandidateUris(savedUris: Iterable<string>): string[] {
  const out = new Set<string>()
  for (const uri of savedUris) {
    const ref = parseAtUri(uri)
    if (!ref) continue
    for (const collection of eventCollections()) {
      out.add(atUri(ref.did, collection, ref.rkey))
    }
  }
  return [...out]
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
  const saved = savedRefKeys(savedUris)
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
