import type { VenueEvent } from '#/lib/events/types'
import type { ActorProfile } from '#/lib/venues/types'

// Activity kinds — all of them people-actions (VEN-869): going/interested
// derive from community.lexicon.calendar.rsvp records across the network
// (VEN-840); posted derives from app.bsky.feed.post records whose embed
// quotes an indexed event (VEN-867). There is no distinct "invite" kind: no
// invite lexicon has network adoption, so an invite IS a post quoting the
// event — one kind covers both. Event-record news (added/updated/cancelled/
// soldout, VEN-848) was removed in VEN-869: the feed shows what people are
// doing, never event-record housekeeping.
export const ACTIVITY_KINDS = ['going', 'interested', 'posted'] as const

export type ActivityKind = (typeof ACTIVITY_KINDS)[number]

// The kinds one RSVP record can produce — the removal set for a status
// flip, retarget, or delete. Deliberately NOT "every social kind": future
// social kinds (posts, invites) will carry actors too, and an RSVP change
// must never clear an actor's post about the same event.
export const RSVP_ACTIVITY_KINDS = ['going', 'interested'] as const
export type RsvpActivityKind = (typeof RSVP_ACTIVITY_KINDS)[number]

// One entry in the activity log. `at` orders the feed: the record's own
// createdAt (so a backfilled historical repo lands in the past, not at the
// top). `actor` is the DID behind the entry — who RSVPed or posted. `rkey`
// and `text` exist only on posted entries: the rkey identifies the quoting
// post record (the subject of the social action row), the text is its
// snippet.
export type ActivityEntry = {
  kind: ActivityKind
  uri: string
  at: string
  actor: string
  rkey?: string
  text?: string
}

// The quoting post behind a 'posted' item, resolved for the social action
// row. Counts and cid come from the appview's getPosts; all of them are
// absent when that lookup failed or the post has since been deleted — the
// item still renders, but like/repost (which need the cid for a strongRef)
// stay inert.
export type ActivityPost = {
  uri: string
  did: string
  rkey: string
  cid?: string
  likeCount?: number
  repostCount?: number
  replyCount?: number
}

// The only part of a resolved identity a card can use: it prints a name and
// nothing else. ActorProfile also carries an avatar and a description, and a
// page resolves up to ACTIVITY_LIMIT * CARD_NAME_SLOTS of them — shipping
// those into the landing page's HTML would be bytes a viewer downloads and
// never sees. Narrowed here rather than at the component, because the cost is
// serialization, not rendering.
export type ActivityActorName = Pick<ActorProfile, 'handle' | 'displayName'>

// One person on a card. Null profile when the appview couldn't resolve the
// DID — the phrase degrades to "Someone" rather than printing a DID.
export type ActivityActor = { did: string; profile: ActivityActorName | null }

// One kind's worth of people on a card: "Alice, Bob and Cara are going to:".
// A card for an event three people are going to and one is interested in has
// two of these, going first.
//
// `total` is how many people the line is about; `actors` is the subset whose
// identity the page resolved, capped at CARD_NAME_SLOTS per card. They differ
// on purpose — an event 400 people are going to says so exactly while only
// three profiles were fetched or serialized — so the count in a phrase comes
// from `total`, never from `actors.length`.
export type ActivityLine = {
  kind: ActivityKind
  actors: ActivityActor[]
  total: number
}

// One card in the feed. Since VEN-1017 a card is an event, not an entry: all
// the RSVPs for one event collapse into a single card whose `lines` list
// everyone, so a popular event appears once instead of repeating the same
// quoted event and save star down the column. Posts are the exception and
// stay one card per actor — each carries its own words and its own
// like/repost row, which one shared card could only render by nesting a card
// inside a card.
//
// `entry` is the card's newest entry: it orders the card in the feed, and on
// a post card it is also the post's own text and rkey. Read `lines` for who
// did what — `entry.kind` is only the newest person's.
export type ActivityItem = {
  entry: ActivityEntry
  event: VenueEvent
  saved: boolean
  lines: ActivityLine[]
  post?: ActivityPost
}

export type ActivityPayload = {
  signedIn: boolean
  items: ActivityItem[]
  degraded: boolean
}

// The one shape of a degraded activity column — "friends unknown, nothing
// rendered as healthy" — shared by every handler that turns a failed walk
// into a payload, so no call site can hand-build a variant that drifts.
export function degradedActivity(signedIn: boolean): ActivityPayload {
  return { signedIn, items: [], degraded: true }
}
