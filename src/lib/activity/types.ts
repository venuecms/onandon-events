import type { VenueEvent } from '#/lib/events/types'
import type { ActorProfile } from '#/lib/venues/types'

// Activity kinds: added/updated/cancelled/soldout derive from event records
// (VEN-848); going/interested derive from community.lexicon.calendar.rsvp
// records across the network (VEN-840); posted derives from app.bsky.feed.post
// records whose embed quotes an indexed event (VEN-867). There is no distinct
// "invite" kind: no invite lexicon has network adoption, so an invite IS a
// post quoting the event — one kind covers both.
export const ACTIVITY_KINDS = [
  'added',
  'updated',
  'cancelled',
  'soldout',
  'going',
  'interested',
  'posted',
] as const

export type ActivityKind = (typeof ACTIVITY_KINDS)[number]

// The one per-kind table every classification derives from: which family
// a kind belongs to decides both its tab category and its feed-dedup
// subject (event kinds collapse per event; rsvp kinds per (event, actor) —
// a going→interested flip is one item; posts per (event, actor) in their
// own family, so an actor's post never swallows their RSVP or vice versa).
// A Record so the compiler forces every new kind to pick a family here,
// and the derived views below can never disagree with it.
export const ACTIVITY_FAMILY: Record<ActivityKind, 'event' | 'rsvp' | 'post'> =
  {
    added: 'event',
    updated: 'event',
    cancelled: 'event',
    soldout: 'event',
    going: 'rsvp',
    interested: 'rsvp',
    posted: 'post',
  }

function categoryOf(kind: ActivityKind): 'event' | 'social' {
  return ACTIVITY_FAMILY[kind] === 'event' ? 'event' : 'social'
}

// Drives the feed's EVENTS | ALL tabs: event-derived kinds show under both,
// social kinds only under ALL. Derived from ACTIVITY_FAMILY so the two
// views cannot drift.
export const ACTIVITY_CATEGORY: Record<ActivityKind, 'event' | 'social'> =
  Object.fromEntries(ACTIVITY_KINDS.map((k) => [k, categoryOf(k)])) as Record<
    ActivityKind,
    'event' | 'social'
  >

export const EVENT_ACTIVITY_KINDS = ACTIVITY_KINDS.filter(
  (k) => ACTIVITY_CATEGORY[k] === 'event',
)

// The kinds one RSVP record can produce — the removal set for a status
// flip, retarget, or delete. Deliberately NOT "every social kind": future
// social kinds (posts, invites) will carry actors too, and an RSVP change
// must never clear an actor's post about the same event.
export const RSVP_ACTIVITY_KINDS = ['going', 'interested'] as const
export type RsvpActivityKind = (typeof RSVP_ACTIVITY_KINDS)[number]

// One entry in the activity log. `at` orders the feed: record createdAt for
// adds, RSVPs and posts (so a backfilled historical repo lands in the past,
// not at the top), ingest time for updates/cancellations (the change is the
// news). `actor` is the DID behind a social entry (who RSVPed or posted);
// event-derived entries carry none — their actor is the publishing venue,
// read off the event itself. `rkey` and `text` exist only on posted entries:
// the rkey identifies the quoting post record (the subject of the social
// action row), the text is its snippet.
export type ActivityEntry = {
  kind: ActivityKind
  uri: string
  at: string
  actor?: string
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

export type ActivityItem = {
  entry: ActivityEntry
  event: VenueEvent
  saved: boolean
  // Resolved identity for a social entry's actor; null profile when the
  // appview couldn't resolve the DID (the phrase degrades to "Someone").
  actor?: { did: string; profile: ActorProfile | null }
  post?: ActivityPost
}

export type ActivityPayload = {
  signedIn: boolean
  items: ActivityItem[]
  degraded: boolean
}
