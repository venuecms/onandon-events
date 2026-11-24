// The activity log's payloads — see @onandon/events-contracts/activity for what each
// field means and why the counts and the resolved actors are separate.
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

// Not a contract: how many faces a card's pile shows before the rest become
// an ellipsis circle, which no response carries. It stays in @onandon/events-core
// because the walk derives CARD_NAME_SLOTS from it — raising one raises the
// other, so a page never resolves a profile it cannot show.
export { MAX_NAMES } from '@onandon/events-core/activity/types'

// The one shape of a degraded activity column — "friends unknown, nothing
// rendered as healthy" — shared by every handler that turns a failed walk
// into a payload, so no call site can hand-build a variant that drifts.
export function degradedActivity(signedIn: boolean): ActivityPayload {
  return { signedIn, items: [], degraded: true }
}
