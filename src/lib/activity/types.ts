import type { VenueEvent } from '#/lib/events/types'
import type { ActorProfile } from '#/lib/venues/types'

// Activity kinds: added/updated/cancelled/soldout derive from event records
// (VEN-848); going/interested derive from community.lexicon.calendar.rsvp
// records across the network (VEN-840). Remaining social kinds (text posts,
// invites) need app.bsky ingestion and arrive in a follow-up.
export const ACTIVITY_KINDS = [
  'added',
  'updated',
  'cancelled',
  'soldout',
  'going',
  'interested',
] as const

export type ActivityKind = (typeof ACTIVITY_KINDS)[number]

// Drives the feed's EVENTS | ALL tabs: event-derived kinds show under both,
// social kinds only under ALL.
export const ACTIVITY_CATEGORY: Record<ActivityKind, 'event' | 'social'> = {
  added: 'event',
  updated: 'event',
  cancelled: 'event',
  soldout: 'event',
  going: 'social',
  interested: 'social',
}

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
// adds and RSVPs (so a backfilled historical repo lands in the past, not at
// the top), ingest time for updates/cancellations (the change is the news).
// `actor` is the DID behind a social entry (who RSVPed); event-derived
// entries carry none — their actor is the publishing venue, read off the
// event itself.
export type ActivityEntry = {
  kind: ActivityKind
  uri: string
  at: string
  actor?: string
}

export type ActivityItem = {
  entry: ActivityEntry
  event: VenueEvent
  saved: boolean
  // Resolved identity for a social entry's actor; null profile when the
  // appview couldn't resolve the DID (the phrase degrades to "Someone").
  actor?: { did: string; profile: ActorProfile | null }
}

export type ActivityPayload = {
  signedIn: boolean
  items: ActivityItem[]
  degraded: boolean
}
