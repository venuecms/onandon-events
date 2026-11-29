import type { RecordRef } from '../atproto/session.ts'
import type {
  RSVP_COLLECTION,
  RsvpStatusRef,
} from '@onandon/events-contracts/primitives'

export {
  RSVP_COLLECTION,
  RSVP_STATUSES,
} from '@onandon/events-contracts/primitives'

export type {
  RsvpStatus,
  RsvpStatusRef,
} from '@onandon/events-contracts/primitives'
export type { ViewerRsvp } from '@onandon/events-contracts'

// Not in contracts: only the PDS write needs `subject`.
export type RsvpRecord = {
  $type: typeof RSVP_COLLECTION
  subject: RecordRef
  status: RsvpStatusRef
  createdAt: string
}
