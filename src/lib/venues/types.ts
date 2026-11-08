import type { CardEvent, EventLocation } from '#/lib/events/types'
import type { VenuePost } from '#/lib/posts/types'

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

// Payload reads one event-derived venue name is worth. A name is only implied
// when every located event the repo published agrees (see sharedVenueName),
// so deciding it exactly means reading all of them — for an aggregator, its
// entire history, which is the read VEN-862 took off the venue page. Above
// this many events the repo is treated as naming no single venue: that is
// already the answer for an aggregator, and the alternative — deriving a name
// from a bounded sample — would title an aggregator's page after whichever of
// its venues the sample happened to contain, which is exactly the confusion
// VEN-844 was about.
//
// The cost is borne by a repo that really is one venue with more than this
// much history: it drops to its appview display name or handle, and to the
// bare DID if that lookup also comes back empty. Accepted deliberately — this
// name is only venueTitle's third fallback, and a megabyte of payload reads
// per page view to improve it is the regression this issue is about.
//
// Lives here rather than beside the derivation so the identity read that
// bounds its URI collection can reach it without importing label.ts, which
// imports presence.ts in the other direction.
export const VENUE_NAME_SCAN_CAP = 250

// The News rail's payload (VEN-1075). Degraded is a failed appview read as
// opposed to an account that posted nothing — the rail renders a retry hint
// for one and an empty state for the other, so the payload has to keep them
// apart.
export type VenueNewsPayload = {
  posts: VenuePost[]
  degraded: boolean
}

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
  // The venue account's own appview identity, resolved for an owner and
  // nobody else. A venue that has published nothing and claimed nothing is
  // not a venue this app knows, so fetchVenueProfile does not consult the
  // appview for it — that gate is what keeps the public read from being a
  // profile-lookup proxy — and its owner would otherwise reach the claim form
  // with nothing but a bare DID. Asking about yourself is not that proxy, and
  // this response is session-scoped and never cached.
  ownerProfile: ActorProfile | null
}

// The public half of a venue page: the same bytes for every viewer, so it
// lives in the shared query cache and carries a CDN cache-control alongside
// the other public reads (VEN-862). Nothing session-dependent may join it —
// see VenuePageViewer for the other half.
export type VenueProfilePayload = {
  did: string
  // False when the DID neither published events we indexed nor claimed a
  // presence here: not a venue this app knows. Nothing else is resolved in
  // that case, and the answer is not cached — an event landing a moment
  // later must not be answered "unknown" from the edge for the whole window.
  known: boolean
  profile: ActorProfile | null
  presence: VenuePresence | null
  // Venue name derived from the DID's events, when they agree on one.
  eventVenueName: string | null
  // The venue's own site and street address, likewise event-derived (the
  // sidecar-backed publishers link each event back to a page on the venue's
  // site, and locate it). Null whenever the events disagree or carry
  // nothing — the page simply doesn't show the line (VEN-1075). A claimed
  // presence URL outranks the derived site at render; these are what the
  // page knows without any claim.
  eventVenueSite: string | null
  eventVenueAddress: EventLocation | null
}

// What a claim write hands back, so the owner's cache patch is total rather
// than partial: both the fields of VenueProfilePayload a claim can change.
// The claim cannot change `profile` (the appview's own record) or `known`
// (claiming makes it true unconditionally).
export type VenueClaimResult = {
  presence: VenuePresence | null
  eventVenueName: string | null
}

// One page of a venue's events, in the index feed's order and under the same
// keyset cursor — a repo's whole history was a megabyte of HTML (VEN-862).
export type VenueEventsPayload = {
  events: CardEvent[]
  nextCursor: string | null
  // How many events this venue has indexed, across all pages.
  matched: number
}
