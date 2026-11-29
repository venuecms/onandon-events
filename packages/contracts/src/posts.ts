import * as z from 'zod'

export const venuePostSchema = z
  .object({ uri: z.string(), text: z.string(), createdAt: z.string() })
  .meta({ id: 'VenuePost' })

export type VenuePost = z.infer<typeof venuePostSchema>
