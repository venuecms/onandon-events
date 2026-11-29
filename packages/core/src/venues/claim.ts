import { buildVenuePresenceRecord } from './profile.ts'
import { VENUE_PROFILE_COLLECTION, VENUE_PROFILE_RKEY } from './types.ts'
import type { AtprotoSession } from '../atproto/session.ts'
import type { VenuePresence, VenuePresenceRecord } from './types.ts'

// The caller must already have verified the session IS the venue DID.
export async function claimVenue(
  session: AtprotoSession,
  presence: VenuePresence,
  now: Date = new Date(),
): Promise<VenuePresenceRecord> {
  const record = buildVenuePresenceRecord(presence, now.toISOString())
  await session.putRecord({
    collection: VENUE_PROFILE_COLLECTION,
    rkey: VENUE_PROFILE_RKEY,
    record,
  })
  return record
}
