import type { RecordRef } from '../atproto/session.ts'
import type {
  RSVP_COLLECTION,
  RsvpStatusRef,
} from '@onandon/events-contracts/primitives'

// community.lexicon.calendar.rsvp — the lexicon Smoke Signal and atmo.rsvp
// read and write, so RSVPs made here show up there and vice versa. The NSID,
// the status tokens and the viewer's read-side shape are @onandon/events-contracts'.
export {
  RSVP_COLLECTION,
  RSVP_STATUSES,
} from '@onandon/events-contracts/primitives'

export type {
  RsvpStatus,
  RsvpStatusRef,
} from '@onandon/events-contracts/primitives'
export type { ViewerRsvp } from '@onandon/events-contracts'

// Stays here rather than in contracts: `subject` is a strong ref the PDS
// write needs, not a field any response carries.
export type RsvpRecord = {
  $type: typeof RSVP_COLLECTION
  subject: RecordRef
  status: RsvpStatusRef
  createdAt: string
}
