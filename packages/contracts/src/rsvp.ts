import { isValidRecordKey } from '@atproto/syntax'
import * as z from 'zod'
import { RSVP_STATUSES } from './constants.ts'
import { coerced } from './schema.ts'

export const rsvpStatusSchema = z
  .enum(RSVP_STATUSES)
  .meta({ id: 'RsvpStatus', example: 'going' })

// `status` is null for a foreign token; the record still exists and must be
// targeted, not duplicated.
export const viewerRsvpSchema = z
  .object({ rkey: z.string(), status: rsvpStatusSchema.nullable() })
  .meta({ id: 'ViewerRsvp' })

export type ViewerRsvp = z.infer<typeof viewerRsvpSchema>

export const rsvpInputSchema = z
  .object({
    did: z.string().min(1),
    rkey: z.string().min(1),
    status: rsvpStatusSchema.nullable(),
    /** A string targets that record, `null` asserts none, `undefined` makes the server scan. */
    knownRkey: z
      .string()
      .refine(isValidRecordKey, 'invalid rsvp rkey')
      .nullable()
      .optional(),
  })
  .meta({ id: 'RsvpInput' })

export type RsvpInput = z.infer<typeof rsvpInputSchema>

// `status: null` clears. Matched, not coerced: a foreign namespace ref must not
// be rewritten as a community token.
export const rsvpInputInputSchema = coerced(
  (data) => ({
    did: typeof data.did === 'string' ? data.did.trim() : '',
    rkey: typeof data.rkey === 'string' ? data.rkey.trim() : '',
    status: data.status ?? null,
    knownRkey: data.knownRkey,
  }),
  rsvpInputSchema,
)
