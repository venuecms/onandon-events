import type { RecordRef } from '#/lib/auth/session'

// community.lexicon.calendar.rsvp — the lexicon Smoke Signal and atmo.rsvp
// read and write, so RSVPs made here show up there and vice versa.
export const RSVP_COLLECTION = 'community.lexicon.calendar.rsvp'

export const RSVP_STATUSES = ['going', 'interested', 'notgoing'] as const
export type RsvpStatus = (typeof RSVP_STATUSES)[number]

export type RsvpStatusRef = `${typeof RSVP_COLLECTION}#${RsvpStatus}`

export type RsvpRecord = {
  $type: typeof RSVP_COLLECTION
  subject: RecordRef
  status: RsvpStatusRef
  createdAt: string
}

// The viewer's existing RSVP in their own repo. `status` is null when the
// record carries a status token we don't recognize (written by another app);
// the record still exists and set/clear must target it, not duplicate it.
export type ViewerRsvp = {
  rkey: string
  status: RsvpStatus | null
}

export type ViewerRsvpState = {
  signedIn: boolean
  status: RsvpStatus | null
}
