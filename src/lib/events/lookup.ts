import '@tanstack/react-start/server-only'
import { getAllEvents } from './jetstream'
import { atUri, eventCollections } from './parse'
import { loadEventByUris } from './store'
import type { VenueEvent } from './types'

// Server-only event lookup helpers shared by the events and rsvp server fns.
// They must NOT live in a createServerFn module: the client compilation of
// those modules keeps plain exports verbatim, which would drag the redis
// store into the browser bundle — see client-safe-imports.test.ts (VEN-841).

// O(1) point lookup across the ingested collections; fall back to the
// full load (which also triggers a freshness check) only on a miss, e.g.
// a cold store hit directly on a detail URL.
export async function lookupEvent(
  did: string,
  rkey: string,
): Promise<VenueEvent | null> {
  const candidates = eventCollections().map((collection) =>
    atUri(did, collection, rkey),
  )
  const direct = await loadEventByUris(candidates)
  if (direct) return direct
  const all = await getAllEvents()
  return all.find((e) => e.did === did && e.rkey === rkey) ?? null
}

// Shared did/rkey coercion for server fns that address one event record.
export function toEventRef(data: { did: string; rkey: string }): {
  did: string
  rkey: string
} {
  return { did: String(data.did), rkey: String(data.rkey) }
}
