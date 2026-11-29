import type { ActivityPayload } from '@onandon/events-contracts'

export type {
  ActivityActor,
  ActivityActorProfile,
  ActivityEntry,
  ActivityItem,
  ActivityKind,
  ActivityLine,
  ActivityPayload,
  RsvpActivityKind,
} from '@onandon/events-contracts'

export {
  ACTIVITY_KINDS,
  RSVP_ACTIVITY_KINDS,
} from '@onandon/events-contracts/primitives'

// Stays in core: the walk derives CARD_NAME_SLOTS from it.
export { MAX_NAMES } from '@onandon/events-core/activity/types'

export function degradedActivity(signedIn: boolean): ActivityPayload {
  return { signedIn, items: [], degraded: true }
}
