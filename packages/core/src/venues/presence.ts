import {
  didsWithEvents,
  getVenuePresence,
  getVenuePresences,
} from '../events/store.ts'
import { ensureFresh, getEventUrisByDid } from '../events/jetstream.ts'
import { presenceFromRecord } from './profile.ts'
import { VENUE_NAME_SCAN_CAP } from './types.ts'
import type { VenuePresence } from './types.ts'

// The single reader of the presence mirror, so "is this a claimed venue" can't diverge between callers.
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

/**
 * Claimed, not merely known: only a presence record is written with the venue's own key.
 * A `null` name means no tick, since a tick beside a `locations[]` fallback would verify a room name.
 */
export async function claimedVenueNames(
  dids: string[],
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>()
  for (const [did, raw] of await getVenuePresences(dids)) {
    // Must match loadVenuePresence's parse.
    let presence: VenuePresence | null = null
    try {
      presence = presenceFromRecord(JSON.parse(raw))
    } catch {
      presence = null
    }
    if (presence) out.set(did, presence.name ?? null)
  }
  return out
}

// Known = claimed a presence here, or published events we indexed.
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

export type VenueIdentity = {
  presence: VenuePresence | null
  // Capped, and empty when a claimed name settled it: never page events from this.
  uris: string[]
  known: boolean
}

export async function loadVenueIdentity(did: string): Promise<VenueIdentity> {
  const presence = await loadVenuePresence(did)
  // A claimed name wins in venueTitle, so the event-derived name is unreachable.
  if (presence?.name) return { presence, uris: [], known: true }
  const uris = await getEventUrisByDid(did, { limit: VENUE_NAME_SCAN_CAP })
  return { presence, uris, known: presence !== null || uris.length > 0 }
}
