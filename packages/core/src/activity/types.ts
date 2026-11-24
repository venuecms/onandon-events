// The activity log's payloads, defined once in @onandon/events-contracts — see
// contracts/src/activity.ts for what each field means and why a card's
// per-kind count and the actors it resolved are deliberately separate.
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

// The one shape of a degraded activity column — "friends unknown, nothing
// rendered as healthy" — shared by every handler that turns a failed walk
// into a payload, so no call site can hand-build a variant that drifts.
export function degradedActivity(signedIn: boolean): ActivityPayload {
  return { signedIn, items: [], degraded: true }
}

// How many faces a card's pile shows before the rest become an ellipsis
// circle. Not a contract — no response carries it — so it stays here, where
// the walk derives CARD_NAME_SLOTS from it: raising one raises the other, and
// a page never resolves a profile it cannot show.
export const MAX_NAMES = 4
