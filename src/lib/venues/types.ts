import type { VenueEvent } from '#/lib/events/types'

// A venue is the publishing identity (DID) behind events — the venuecms
// model, where the venue has its own atproto account and events are published
// from it. Claiming a venue therefore means signing in AS that DID and
// writing a self-declared presence record into your own repo; there is no
// separate link table to get out of sync.
export const VENUE_PROFILE_COLLECTION = 'events.atoll.venue.profile'
// One presence per venue repo: a fixed rkey makes the claim a putRecord
// upsert instead of a scan-then-create.
export const VENUE_PROFILE_RKEY = 'self'

// The editable part of the venue's self-declared presence.
export type VenuePresence = {
  name?: string
  description?: string
  url?: string
}

// Caps bound what a claim can write into the venue's repo (and our mirror);
// a presence is a short self-introduction, not a document. Shared with the
// form so client maxLength and server validation can't drift.
export const PRESENCE_FIELD_MAX = {
  name: 120,
  description: 1000,
  url: 500,
} as const

export type VenuePresenceRecord = VenuePresence & {
  $type: typeof VENUE_PROFILE_COLLECTION
  createdAt: string
}

// Identity facts resolved from the public appview (app.bsky.actor.getProfile).
export type ActorProfile = {
  handle?: string
  displayName?: string
  avatar?: string
  description?: string
}

export type VenuePageViewer = {
  signedIn: boolean
  following: boolean
  // The signed-in session's DID is the venue DID — the only control check
  // that needs no out-of-band verification.
  isOwner: boolean
}

export type VenuePagePayload = {
  did: string
  profile: ActorProfile | null
  presence: VenuePresence | null
  // Venue name derived from the DID's events, when they agree on one.
  eventVenueName: string | null
  events: VenueEvent[]
  viewer: VenuePageViewer
}
