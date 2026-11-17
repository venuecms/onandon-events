// The lexicon NSIDs, token sets and field caps the schemas are built from, in
// a module with no zod import. The UI reads most of these — a status picker,
// the claim form's maxLength — and the client bundle must not take zod along
// for them, so they live here and the schemas are derived from them rather
// than the other way round. That also makes `RSVP_STATUSES` and
// `rsvpStatusSchema.options` the same tuple, which cannot drift.

// community.lexicon.calendar.rsvp — the lexicon Smoke Signal and atmo.rsvp
// read and write, so RSVPs made here show up there and vice versa.
export const RSVP_COLLECTION = 'community.lexicon.calendar.rsvp'

export const RSVP_STATUSES = ['going', 'interested', 'notgoing'] as const
export type RsvpStatus = (typeof RSVP_STATUSES)[number]
export type RsvpStatusRef = `${typeof RSVP_COLLECTION}#${RsvpStatus}`

// community.lexicon.calendar.event — the collection an event composed here is
// published into, and the first one core ingests. Named here rather than in
// core's parse.ts so what the compose form writes and what the index reads
// cannot become two strings.
export const EVENT_COLLECTION = 'community.lexicon.calendar.event'

// Caps on what the compose form writes into the author's repo. Shared with the
// form so client maxLength and server validation can't drift, the way
// PRESENCE_FIELD_MAX is.
export const EVENT_FIELD_MAX = {
  name: 300,
  description: 3000,
  location: 200,
  tag: 64,
  alt: 1000,
  // A geocoder's one-line answer, which is longer than anything a viewer types
  // into the location field: Nominatim's display_name runs house number to
  // country.
  placeLabel: 500,
} as const

export const EVENT_TAGS_MAX = 10

// The one lexicon variant a coordinate belongs to. Written beside the address
// rather than inside it: `locations[]` is a union, the geo member carries no
// street and the address member carries no latitude, so a located event is two
// entries — which is what the index already reads back and what addressLines
// folds into one line.
export const GEO_LOCATION_TYPE = 'community.lexicon.location.geo'
export const ADDRESS_LOCATION_TYPE = 'community.lexicon.location.address'

// How many places a lookup offers. Enough to tell "Berghain" from "Berghain
// Kantine" without turning the compose modal into a results page — and the
// list is read in a modal, so a longer one would scroll the form away.
export const GEOCODE_RESULTS_MAX = 5

// How far back the index reaches, in days, before an operator overrides it
// (EVENT_MAX_AGE_DAYS). Events that ended more than ~a month ago are not worth
// indexing, and without a floor the network-wide backfill would pull every
// repo's full multi-year history into the store (VEN-971).
//
// Here rather than in core because the compose form bounds its date picker by
// it: a mistyped year is then refused where it is typed, rather than published
// into a page the horizon will not serve.
export const EVENT_MAX_AGE_DAYS_DEFAULT = 30

// The cover a compose request may carry, as decoded bytes. The form downscales
// before it encodes, so this is a backstop against a hand-built request rather
// than a limit a viewer meets — and it has to be one, since the bytes travel
// base64 inside a JSON body that a serverless platform caps at a few MB.
export const EVENT_IMAGE_BYTES_MAX = 1_000_000

// What the author's PDS is offered as a cover. Narrower than `image/*` on
// purpose: the form re-encodes whatever was picked, so this is the set it
// produces, and anything else is a hand-built request.
export const EVENT_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const
export type EventImageMimeType = (typeof EVENT_IMAGE_MIME_TYPES)[number]

// Saving an event writes the community bookmark lexicon (subject = the
// event's at:// URI), so saves made here are readable by any other bookmark
// client. Following a venue has no community lexicon yet, so it lives in our
// own namespace with the venue's DID as subject.
export const BOOKMARK_COLLECTION = 'community.lexicon.bookmarks.bookmark'
export const FOLLOW_COLLECTION = 'events.atoll.graph.follow'

// The app.bsky collection the social layer touches. A post whose embed quotes
// an indexed event is activity news — VEN-867 treats invites as exactly these
// posts, since no distinct invite lexicon has network adoption.
export const POST_COLLECTION = 'app.bsky.feed.post'

// A venue is the publishing identity (DID) behind events. Claiming one means
// signing in AS that DID and writing a self-declared presence into your own
// repo; there is no separate link table to get out of sync. One presence per
// repo: a fixed rkey makes the claim a putRecord upsert, not a scan-then-create.
export const VENUE_PROFILE_COLLECTION = 'events.atoll.venue.profile'
export const VENUE_PROFILE_RKEY = 'self'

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
// this many events the repo is treated as naming no single venue.
export const VENUE_NAME_SCAN_CAP = 250

// Activity kinds — all of them people-actions (VEN-869): going/interested
// derive from RSVP records across the network (VEN-840); posted derives from
// posts whose embed quotes an indexed event (VEN-867). There is no distinct
// "invite" kind: no invite lexicon has network adoption, so an invite IS a
// post quoting the event.
export const ACTIVITY_KINDS = ['going', 'interested', 'posted'] as const
export type ActivityKind = (typeof ACTIVITY_KINDS)[number]

// The kinds one RSVP record can produce — the removal set for a status flip,
// retarget, or delete. Deliberately NOT "every social kind": future social
// kinds carry actors too, and an RSVP change must never clear an actor's post
// about the same event.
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

// An event without its prose and media, for readers that scan many rows and
// never render those fields (map pins, facet options, starter packs). The
// omitted fields are the bulk of a stored payload, and leaving them out of the
// type makes reading one a compile error rather than a silent undefined.
export const LEAN_EVENT_OMITS = [
  'description',
  'descriptionFacets',
  'uris',
  'image',
] as const

// What an event card draws: the lean fields plus the image. For lists of
// events, where the prose and links are read only on the event's own page.
export const CARD_EVENT_OMITS = [
  'description',
  'descriptionFacets',
  'uris',
] as const
