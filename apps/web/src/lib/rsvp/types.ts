// community.lexicon.calendar.rsvp — the lexicon Smoke Signal and atmo.rsvp
// read and write, so RSVPs made here show up there and vice versa.
//
// RsvpRecord is deliberately absent: `subject` on it is a strong ref the PDS
// write needs, not a field any response carries, so it stays in @onandon-events/core
// beside the writer that builds it.
export {
  RSVP_COLLECTION,
  RSVP_STATUSES,
} from '@onandon-events/contracts/primitives'

export type {
  RsvpInput,
  RsvpStatus,
  RsvpStatusRef,
  ViewerRsvp,
} from '@onandon-events/contracts'
