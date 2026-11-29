import { eventRefInputSchema } from '@onandon/events-contracts'
import { ensureFresh } from './jetstream.ts'
import { atUri, eventCollections } from './parse.ts'
import { loadEventByUris } from './store.ts'
import type { EventRef } from '@onandon/events-contracts'
import type { VenueEvent } from './types.ts'

// A miss gets one freshness check and one more point read, so a cold store
// fills itself; never a table read per miss.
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

export function toEventRef(data: EventRef): EventRef {
  return eventRefInputSchema.parse(data)
}
