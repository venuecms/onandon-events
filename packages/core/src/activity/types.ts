export {
  ACTIVITY_KINDS,
  RSVP_ACTIVITY_KINDS,
} from '@onandon/events-contracts/primitives'

export type {
  ActivityKind,
  RsvpActivityKind,
} from '@onandon/events-contracts/primitives'

export type {
  ActivityActor,
  ActivityActorProfile,
  ActivityEntry,
  ActivityItem,
  ActivityLine,
  ActivityPayload,
} from '@onandon/events-contracts'

import type { ActivityPayload } from '@onandon/events-contracts'

export function degradedActivity(signedIn: boolean): ActivityPayload {
  return { signedIn, items: [], degraded: true }
}

// Not a contract; CARD_NAME_SLOTS derives from it, so a page never resolves a
// profile it cannot show.
export const MAX_NAMES = 4
