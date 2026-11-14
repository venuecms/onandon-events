import { rsvpInputInputSchema } from '@atoll/contracts'
import type { RsvpInput } from '@atoll/contracts'

// RSVP write input. The rules — our own bare status tokens only, a tri-state
// knownRkey, real record-key validation — live in @atoll/contracts, which is
// also where the equivalence suite pins them.
export type { RsvpInput } from '@atoll/contracts'

export function toRsvpInput(data: unknown): RsvpInput {
  return rsvpInputInputSchema.parse(data)
}
