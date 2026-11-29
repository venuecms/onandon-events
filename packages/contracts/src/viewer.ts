import * as z from 'zod'
import { rsvpStatusSchema } from './rsvp.ts'

// `rkey`: a string targets that record, `null` means none found, absent means
// the scan failed and the next submit must rescan. `degraded` stops `status: null`
// rendering as "not RSVP'd" after a failed scan.
export const viewerRsvpSelectionSchema = z
  .object({
    status: rsvpStatusSchema.nullable(),
    rkey: z.string().nullable().optional(),
    degraded: z.boolean(),
  })
  .meta({ id: 'ViewerRsvpSelection' })

export type ViewerRsvpSelection = z.infer<typeof viewerRsvpSelectionSchema>

// `degraded`: the PDS read failed and the flags are defaults. Unlike RSVP, a
// wrong `saved` has no recovery on the write path.
export const viewerCurationSchema = z
  .object({
    saved: z.boolean(),
    following: z.boolean(),
    degraded: z.boolean(),
  })
  .meta({ id: 'ViewerCuration' })

export type ViewerCuration = z.infer<typeof viewerCurationSchema>

// Fetched after mount, not in the loader: it reads the viewer's PDS.
export const viewerEventStateSchema = z
  .object({
    signedIn: z.boolean(),
    rsvp: viewerRsvpSelectionSchema,
    curation: viewerCurationSchema,
  })
  .meta({ id: 'ViewerEventState' })

export type ViewerEventState = z.infer<typeof viewerEventStateSchema>
