import * as z from 'zod'

// One of the venue account's own posts, as the venue page's News rail shows
// it (VEN-1075): what the card prints, plus the at-uri the permalink is cut
// from. Counts and embeds deliberately stay on the appview — the rail reads,
// it does not act.
export const venuePostSchema = z
  .object({ uri: z.string(), text: z.string(), createdAt: z.string() })
  .meta({ id: 'VenuePost' })

export type VenuePost = z.infer<typeof venuePostSchema>
