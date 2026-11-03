import {
  eventCollections,
  parseAtUri,
  startInstantMs,
} from '#/lib/events/parse'
import { refKey, savedRefKeys } from './feed'
import type { VenueEvent } from '#/lib/events/types'

export type SavedList = {
  items: VenueEvent[]
  /**
   * Bookmarks that refer to an event the store could not produce. Saved
   * events age out of the retention horizon, so a list that just came back
   * shorter than the viewer's bookmark collection would be silently
   * incomplete — the page says how many instead. Counted per event, not per
   * record: two devices saving at once each write a bookmark.
   */
  unavailable: number
}

// The events a set of bookmark subjects *claims*, which is a narrower question
// than which ones composeSaved will match. community.lexicon.bookmarks.bookmark
// is a shared community collection: another client's bookmarks of posts,
// profiles or anything else live in the viewer's copy of it, resolve to no
// event here, and must not be reported as saved events that went missing —
// which is what counting every record reference would do.
//
// Bounded by eventCollections(), the same bound savedCandidateUris reads. A
// bookmark of an event under a collection this deployment has stopped
// ingesting therefore goes uncounted rather than reported missing; that is the
// quieter half of the trade savedCandidateUris already documents, and it needs
// JETSTREAM_COLLECTIONS to have been narrowed after the bookmark was written.
function bookmarkedEventKeys(savedUris: string[]): Set<string> {
  const collections = new Set(eventCollections())
  const keys = new Set<string>()
  for (const uri of savedUris) {
    const ref = parseAtUri(uri)
    if (ref && collections.has(ref.collection)) {
      keys.add(refKey(ref.did, ref.rkey))
    }
  }
  return keys
}

// The Saved page's list: every event the viewer bookmarked that the store can
// still resolve, soonest first with undated events last — the order every
// other event list in the app is read in, so whenSections buckets it the same
// way (and files what has already happened under "Earlier", which is where a
// saved event belongs rather than nowhere).
//
// Saved alone, with no venue-follow leg: this is the list of things the viewer
// chose, which is what makes it worth a page of its own next to For You.
// `string[]` rather than the `Iterable<string>` composeFeed takes, and the
// difference is load-bearing: this reads the subjects twice (once for the
// match set, once for the claim set), so a one-shot iterable would quietly
// report `unavailable: 0` on its second pass. The caller has an array.
export function composeSaved(
  events: VenueEvent[],
  savedUris: string[],
): SavedList {
  // Matching stays collection-blind, exactly as composeFeed's does: a bookmark
  // written against another collection variant of the same record still
  // addresses the stored event, and refusing it here would hide an event the
  // For You feed happily shows.
  const saved = savedRefKeys(savedUris)
  // By (did, rkey), not by uri: savedCandidateUris fans each bookmark out
  // across every ingested collection, so a record the store holds under two
  // of them comes back as two events with different URIs — one saved event,
  // which dedupeByUri cannot see and the page must not show twice.
  const seen = new Set<string>()
  const picked: Array<{ event: VenueEvent; startMs: number }> = []
  for (const event of events) {
    const key = refKey(event.did, event.rkey)
    if (!saved.has(key) || seen.has(key)) continue
    seen.add(key)
    picked.push({ event, startMs: startInstantMs(event.startsAt) })
  }
  picked.sort((a, b) => a.startMs - b.startMs)
  // Counted over what was claimed rather than as a difference of two sizes:
  // the claim set is the narrow one and the match set the wide one, so
  // subtracting them could go negative on a viewer whose event turned up via a
  // bookmark this count deliberately ignores.
  let unavailable = 0
  for (const key of bookmarkedEventKeys(savedUris)) {
    if (!seen.has(key)) unavailable++
  }
  return { items: picked.map(({ event }) => event), unavailable }
}
