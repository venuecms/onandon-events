// No zod import: the UI reads these, and the schemas derive from them.

// The lexicon Smoke Signal and atmo.rsvp use, so RSVPs interoperate.
export const RSVP_COLLECTION = 'community.lexicon.calendar.rsvp'

export const RSVP_STATUSES = ['going', 'interested', 'notgoing'] as const
export type RsvpStatus = (typeof RSVP_STATUSES)[number]
export type RsvpStatusRef = `${typeof RSVP_COLLECTION}#${RsvpStatus}`

export const EVENT_COLLECTION = 'community.lexicon.calendar.event'

// Shared with the compose form so client maxLength and server validation agree.
export const EVENT_FIELD_MAX = {
  name: 300,
  description: 3000,
  location: 200,
  tag: 64,
  alt: 1000,
  placeLabel: 500,
} as const

export const EVENT_TAGS_MAX = 10

// A located event carries geo and address as two `locations[]` entries.
export const GEO_LOCATION_TYPE = 'community.lexicon.location.geo'
export const ADDRESS_LOCATION_TYPE = 'community.lexicon.location.address'

export const GEOCODE_RESULTS_MAX = 5

// Overridable by EVENT_MAX_AGE_DAYS. Here, not in core, because the compose
// form bounds its date picker by it.
export const EVENT_MAX_AGE_DAYS_DEFAULT = 30

// Decoded bytes. A backstop: the base64 JSON body is capped at a few MB by the platform.
export const EVENT_IMAGE_BYTES_MAX = 1_000_000

// The set the form re-encodes to; anything else is a hand-built request.
export const EVENT_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const
export type EventImageMimeType = (typeof EVENT_IMAGE_MIME_TYPES)[number]

// Follow has no community lexicon yet, so it lives in our namespace.
export const BOOKMARK_COLLECTION = 'community.lexicon.bookmarks.bookmark'
export const FOLLOW_COLLECTION = 'events.atoll.graph.follow'

export const POST_COLLECTION = 'app.bsky.feed.post'

// Fixed rkey: a claim is a putRecord upsert, one presence per repo.
export const VENUE_PROFILE_COLLECTION = 'events.atoll.venue.profile'
export const VENUE_PROFILE_RKEY = 'self'

// Shared with the claim form so client maxLength and server validation agree.
export const PRESENCE_FIELD_MAX = {
  name: 120,
  description: 1000,
  url: 500,
} as const

// Above this many events a repo is treated as naming no single venue.
export const VENUE_NAME_SCAN_CAP = 250

export const ACTIVITY_KINDS = ['going', 'interested', 'posted'] as const
export type ActivityKind = (typeof ACTIVITY_KINDS)[number]

// The removal set for an RSVP change. Not every social kind: an RSVP change
// must never clear the actor's post about the same event.
export const RSVP_ACTIVITY_KINDS = ['going', 'interested'] as const
export type RsvpActivityKind = (typeof RSVP_ACTIVITY_KINDS)[number]

export const FACET_KINDS = ['location', 'tag', 'artist', 'city'] as const
export type FacetKind = (typeof FACET_KINDS)[number]

export const EVENT_MODES = ['inperson', 'virtual', 'hybrid'] as const
export type EventMode = (typeof EVENT_MODES)[number]

export const FEED_REASONS = ['saved', 'following', 'friends'] as const
export type FeedReason = (typeof FEED_REASONS)[number]

export const MAP_SCOPES = ['followed', 'all', 'needs-location'] as const
export type MapScope = (typeof MAP_SCOPES)[number]

export const MAX_PACK_VENUES = 5

// Omitted from the type so reading a dropped field is a compile error.
export const LEAN_EVENT_OMITS = [
  'description',
  'descriptionFacets',
  'uris',
  'image',
] as const

export const CARD_EVENT_OMITS = [
  'description',
  'descriptionFacets',
  'uris',
] as const
