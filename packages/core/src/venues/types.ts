// A venue is the publishing identity (DID) behind events — the venuecms
// model, where the venue has its own atproto account and events are published
// from it. Claiming a venue therefore means signing in AS that DID and
// writing a self-declared presence record into your own repo; there is no
// separate link table to get out of sync.
//
// All of it is defined once in @onandon-events/contracts — see
// contracts/src/venues.ts for the field caps, the name-scan bound, and why
// the public and viewer halves of a venue page are separate payloads.
export {
  PRESENCE_FIELD_MAX,
  VENUE_NAME_SCAN_CAP,
  VENUE_PROFILE_COLLECTION,
  VENUE_PROFILE_RKEY,
} from '@onandon-events/contracts/primitives'

export type {
  ActorProfile,
  VenueClaimResult,
  VenueEventsPayload,
  VenueNewsPayload,
  VenuePageViewer,
  VenuePresence,
  VenuePresenceRecord,
  VenueProfilePayload,
} from '@onandon-events/contracts'
