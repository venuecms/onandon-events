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
