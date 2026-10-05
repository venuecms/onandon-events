import '@tanstack/react-start/server-only'
import { didsWithEvents, getVenuePresence } from '#/lib/events/store'
import { ensureFresh } from '#/lib/events/jetstream'
import { presenceFromRecord } from './profile'
import type { VenuePresence } from './types'

// The single reader of the redis presence mirror, shared by the venue page
// and the follow gate so "is this a claimed venue" can never diverge between
// them: a mirrored value that fails to parse — or whose fields were all
// dropped — counts as no presence everywhere. Lives outside the serverFn
// module for the same VEN-841 reason as events/lookup.ts.
export async function loadVenuePresence(
  did: string,
): Promise<VenuePresence | null> {
  const raw = await getVenuePresence(did)
  if (!raw) return null
  try {
    return presenceFromRecord(JSON.parse(raw))
  } catch {
    return null
  }
}

// The single "is this a venue this app knows" rule: it claimed a presence
// here, or it published events we indexed. One body for any batch size, so
// the single-DID follow gate and the pack follow gate cannot diverge.
// Presence first — the mirror reads settle the claimed case without touching
// the event index, and the index is then scanned once for whatever remains.
export async function knownVenueDids(dids: string[]): Promise<Set<string>> {
  const unique = [...new Set(dids)]
  const presences = await Promise.all(unique.map((d) => loadVenuePresence(d)))
  const known = new Set(unique.filter((_, i) => presences[i] !== null))
  const residue = unique.filter((d) => !known.has(d))
  if (residue.length > 0) {
    await ensureFresh()
    for (const did of await didsWithEvents(residue)) known.add(did)
  }
  return known
}

export async function isKnownVenue(did: string): Promise<boolean> {
  return (await knownVenueDids([did])).has(did)
}
