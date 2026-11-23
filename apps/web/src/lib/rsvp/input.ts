import { rsvpInputInputSchema } from '@onandon/contracts'
import type { RsvpInput } from '@onandon/contracts'

// RSVP write input. The rules — our own bare status tokens only, a tri-state
// knownRkey, real record-key validation — live in @onandon/contracts, which is
// also where the equivalence suite pins them.
export type { RsvpInput } from '@onandon/contracts'

export function toRsvpInput(data: unknown): RsvpInput {
  return rsvpInputInputSchema.parse(data)
}
