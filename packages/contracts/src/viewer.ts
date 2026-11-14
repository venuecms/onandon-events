import * as z from 'zod'
import { rsvpStatusSchema } from './rsvp.ts'

// The viewer's own RSVP for one event, as this session knows it. `rkey` is
// tri-state and the distinction is load-bearing (VEN-845): a string targets
// that record, `null` means the scan ran and found none, and *absent* means
// unknown — a failed scan — so the next submit must rescan rather than mint a
// duplicate RSVP.
//
// `degraded` is that same failure stated for the reader rather than the
// writer: `status: null` would otherwise render as "this viewer has not
// RSVP'd", which is a claim the failed scan never made.
export const viewerRsvpSelectionSchema = z
  .object({
    status: rsvpStatusSchema.nullable(),
    rkey: z.string().nullable().optional(),
    degraded: z.boolean(),
  })
  .meta({ id: 'ViewerRsvpSelection' })

export type ViewerRsvpSelection = z.infer<typeof viewerRsvpSelectionSchema>

// The viewer's curation of one event: bookmarked, and following the repo that
// published it.
//
// `degraded` marks the flags as defaults rather than answers — the viewer's
// PDS failed the read. It has to be said out loud, because unlike the RSVP
// half (where an absent `rkey` makes the server rescan on submit) a wrong
// `saved` has no recovery on the write path: the toggle would just re-save
// what is already saved and report success.
export const viewerCurationSchema = z
  .object({
    saved: z.boolean(),
    following: z.boolean(),
    degraded: z.boolean(),
  })
  .meta({ id: 'ViewerCuration' })

export type ViewerCuration = z.infer<typeof viewerCurationSchema>

// Everything an event page shows that belongs to the viewer looking at it.
// Fetched from the components after mount rather than in the route loader,
// because it reads the viewer's own PDS and must not sit on the navigation's
// critical path (VEN-861).
export const viewerEventStateSchema = z
  .object({
    signedIn: z.boolean(),
    rsvp: viewerRsvpSelectionSchema,
    curation: viewerCurationSchema,
  })
  .meta({ id: 'ViewerEventState' })

export type ViewerEventState = z.infer<typeof viewerEventStateSchema>
