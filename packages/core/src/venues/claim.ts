import { buildVenuePresenceRecord } from './profile.ts'
import { VENUE_PROFILE_COLLECTION, VENUE_PROFILE_RKEY } from './types.ts'
import type { AtprotoSession } from '../atproto/session.ts'
import type { VenuePresence, VenuePresenceRecord } from './types.ts'

// Claiming a venue is the venue account writing its own presence record —
// the caller has already verified the session IS the venue DID. The fixed
// rkey makes a re-claim a putRecord upsert, so editing the presence later
// can never accumulate duplicate records.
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
