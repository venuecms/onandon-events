// The activity log's payloads — see @atoll/contracts/activity for what each
// field means and why the counts and the resolved actors are separate.
import type { ActivityPayload } from '@atoll/contracts'

export type {
  ActivityActor,
  ActivityActorProfile,
  ActivityEntry,
  ActivityItem,
  ActivityKind,
  ActivityLine,
  ActivityPayload,
  RsvpActivityKind,
} from '@atoll/contracts'

export {
  ACTIVITY_KINDS,
  RSVP_ACTIVITY_KINDS,
} from '@atoll/contracts/primitives'

// Not a contract: how many faces a card's pile shows before the rest become
// an ellipsis circle, which no response carries. It stays in @atoll/core
// because the walk derives CARD_NAME_SLOTS from it — raising one raises the
// other, so a page never resolves a profile it cannot show.
export { MAX_NAMES } from '@atoll/core/activity/types'

// The one shape of a degraded activity column — "friends unknown, nothing
// rendered as healthy" — shared by every handler that turns a failed walk
// into a payload, so no call site can hand-build a variant that drifts.
export function degradedActivity(signedIn: boolean): ActivityPayload {
  return { signedIn, items: [], degraded: true }
}
