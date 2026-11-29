import {
  eventCollections,
  parseAtUri,
  refKey,
  refKeysOf,
  startInstantMs,
} from '../events/parse.ts'
import type { CardEvent } from '../events/types.ts'

export type SavedList = {
  items: CardEvent[]
  /** Bookmarked events the store no longer holds, counted per event, not per record. */
  unavailable: number
}

// The events a set of bookmarks claims. The bookmark collection is shared with
// other clients, so a reference that resolves to no event must not count as missing.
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

// Takes `string[]`, not an iterable: the subjects are read twice, and a
// one-shot iterable would report `unavailable: 0` on the second pass.
export function composeSaved(
  events: CardEvent[],
  savedUris: string[],
): SavedList {
  const saved = refKeysOf(savedUris)
  // By (did, rkey), not uri: savedCandidateUris fans a bookmark out across
  // collections, so one saved event can come back under two URIs.
  const seen = new Set<string>()
  const picked: Array<{ event: CardEvent; startMs: number }> = []
  for (const event of events) {
    const key = refKey(event.did, event.rkey)
    if (!saved.has(key) || seen.has(key)) continue
    seen.add(key)
    picked.push({ event, startMs: startInstantMs(event.startsAt) })
  }
  picked.sort((a, b) => a.startMs - b.startMs)
  // Counted over the claims, not as a size difference, which could go negative.
  let unavailable = 0
  for (const key of bookmarkedEventKeys(savedUris)) {
    if (!seen.has(key)) unavailable++
  }
  return { items: picked.map(({ event }) => event), unavailable }
}
