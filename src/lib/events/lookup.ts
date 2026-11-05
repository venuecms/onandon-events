import '@tanstack/react-start/server-only'
import { ensureFresh } from './jetstream'
import { atUri, eventCollections } from './parse'
import { loadEventByUris } from './store'
import type { VenueEvent } from './types'

// Server-only event lookup helpers shared by the events and rsvp server fns.
// They must NOT live in a createServerFn module: the client compilation of
// those modules keeps plain exports verbatim, which would drag the redis
// store into the browser bundle — see client-safe-imports.test.ts (VEN-841).

// O(1) point lookup across the ingested collections. A miss gets one freshness
// check and one more point read, so a cold store hit directly on a detail URL
// still fills itself. The candidates cover every collection, so loading the
// whole table could never find anything this misses, and misses are what stale
// links and crawlers produce: they stay dynamic at the edge (see fetchEvent),
// and a table read per miss is a database's whole transfer budget.
export async function lookupEvent(
  did: string,
  rkey: string,
): Promise<VenueEvent | null> {
  const candidates = eventCollections().map((collection) =>
    atUri(did, collection, rkey),
  )
  const direct = await loadEventByUris(candidates)
  if (direct) return direct
  await ensureFresh()
  return loadEventByUris(candidates)
}

// Shared did/rkey coercion for server fns that address one event record.
export function toEventRef(data: { did: string; rkey: string }): {
  did: string
  rkey: string
} {
  return { did: String(data.did), rkey: String(data.rkey) }
}
