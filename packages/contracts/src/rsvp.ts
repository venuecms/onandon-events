import { isValidRecordKey } from '@atproto/syntax'
import * as z from 'zod'
import { RSVP_STATUSES } from './constants.ts'
import { coerced } from './schema.ts'

export const rsvpStatusSchema = z
  .enum(RSVP_STATUSES)
  .meta({ id: 'RsvpStatus', example: 'going' })

// The viewer's existing RSVP in their own repo. `status` is null when the
// record carries a status token we don't recognize (written by another app);
// the record still exists and set/clear must target it, not duplicate it.
export const viewerRsvpSchema = z
  .object({ rkey: z.string(), status: rsvpStatusSchema.nullable() })
  .meta({ id: 'ViewerRsvp' })

export type ViewerRsvp = z.infer<typeof viewerRsvpSchema>

export const rsvpInputSchema = z
  .object({
    did: z.string().min(1),
    rkey: z.string().min(1),
    status: rsvpStatusSchema.nullable(),
    /**
     * The viewer's own RSVP record rkey, as last seen by the client: a string
     * targets that record, `null` asserts none exists, `undefined` means the
     * client doesn't know and the server must scan the repo.
     */
    knownRkey: z
      .string()
      .refine(isValidRecordKey, 'invalid rsvp rkey')
      .nullable()
      .optional(),
  })
  .meta({ id: 'RsvpInput' })

export type RsvpInput = z.infer<typeof rsvpInputSchema>

// `status: null` clears the viewer's RSVP. Unlike the liberal read-path parse,
// write input must be one of our own bare tokens — a foreign namespace ref
// must not be silently rewritten as a community token, so the status is
// matched rather than coerced.
export const rsvpInputInputSchema = coerced(
  (data) => ({
    did: typeof data.did === 'string' ? data.did.trim() : '',
    rkey: typeof data.rkey === 'string' ? data.rkey.trim() : '',
    status: data.status ?? null,
    knownRkey: data.knownRkey,
  }),
  rsvpInputSchema,
)
