import '@tanstack/react-start/server-only'
import { getVenuePresence } from '#/lib/events/store'
import { getEventsByDid } from '#/lib/events/jetstream'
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

// The single "is this a venue this app knows" predicate: it claimed a
// presence here, or it published events we indexed. Presence first — one
// mirror read settles the claimed case without touching the event index.
export async function isKnownVenue(did: string): Promise<boolean> {
  if (await loadVenuePresence(did)) return true
  const events = await getEventsByDid(did)
  return events.length > 0
}
