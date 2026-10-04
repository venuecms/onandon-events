import type { VenueEvent } from '#/lib/events/types'

// Event-derived activity kinds (VEN-848). Social kinds (going/interested
// from RSVPs, text posts, invites) need their own ingestion and arrive in a
// follow-up — the feed's EVENTS | ALL tabs are already shaped for them.
export const ACTIVITY_KINDS = [
  'added',
  'updated',
  'cancelled',
  'soldout',
] as const

export type ActivityKind = (typeof ACTIVITY_KINDS)[number]

// Drives the feed's EVENTS | ALL tabs: every kind today derives from event
// records; social kinds (going/interested, posts, invites) will register
// as 'social' and appear only under ALL.
export const ACTIVITY_CATEGORY: Record<ActivityKind, 'event' | 'social'> = {
  added: 'event',
  updated: 'event',
  cancelled: 'event',
  soldout: 'event',
}

// One entry in the activity log. `at` orders the feed: record createdAt for
// adds (so a backfilled historical repo lands in the past, not at the top),
// ingest time for updates/cancellations (the change is the news).
export type ActivityEntry = {
  kind: ActivityKind
  uri: string
  at: string
}

export type ActivityItem = {
  entry: ActivityEntry
  event: VenueEvent
  saved: boolean
}

export type ActivityPayload = {
  signedIn: boolean
  items: ActivityItem[]
  degraded: boolean
}
