import '@tanstack/react-start/server-only'
import { didsWithEvents, getVenuePresence } from '#/lib/events/store'
import { ensureFresh, getEventUrisByDid } from '#/lib/events/jetstream'
import { presenceFromRecord } from './profile'
import { VENUE_NAME_SCAN_CAP } from './types'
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

// The same rule for one DID, handing back what it was decided from. The venue
// page needs the verdict *and* the URIs — the event-implied venue name is
// derived from them — and asking isKnownVenue then re-reading the URIs walked
// the order index twice per page view (VEN-862). knownVenueDids' presence
// short-circuit is kept, but narrowed: only a claimed *name* settles this
// without an index read, because only a name makes the URIs pointless (see
// below).
export type VenueIdentity = {
  presence: VenuePresence | null
  // Capped at VENUE_NAME_SCAN_CAP + 1: both questions these answer are
  // settled by then — existence needs one, and the name derivation gives up
  // above the cap — so an aggregator's whole URI list never has to be
  // materialised to title its page. Empty when a claimed name settled the
  // verdict without reading the index at all, so this is never the set to
  // page a venue's events from; see loadVenueEventsPage for that.
  uris: string[]
  known: boolean
}

export async function loadVenueIdentity(did: string): Promise<VenueIdentity> {
  const presence = await loadVenuePresence(did)
  // knownVenueDids' short-circuit, kept: a claimed *name* is the first thing
  // venueTitle returns, so the event-derived name behind it is unreachable —
  // reading the index and up to VENUE_NAME_SCAN_CAP payloads to compute it
  // would be pure waste, and the verdict is already settled. The mirror read
  // is one GET; this is the common case for every claimed venue.
  if (presence?.name) return { presence, uris: [], known: true }
  const uris = await getEventUrisByDid(did, { limit: VENUE_NAME_SCAN_CAP })
  return { presence, uris, known: presence !== null || uris.length > 0 }
}
