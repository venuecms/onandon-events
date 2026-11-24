import { rsvpInputInputSchema } from '@onandon-events/contracts'
import type { RsvpInput } from '@onandon-events/contracts'

// RSVP write input. The rules — our own bare status tokens only, a tri-state
// knownRkey, real record-key validation — live in @onandon-events/contracts, which is
// also where the equivalence suite pins them.
export type { RsvpInput } from '@onandon-events/contracts'

export function toRsvpInput(data: unknown): RsvpInput {
  return rsvpInputInputSchema.parse(data)
}
