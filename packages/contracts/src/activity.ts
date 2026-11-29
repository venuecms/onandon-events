import * as z from 'zod'
import { ACTIVITY_KINDS } from './constants.ts'
import { cardEventSchema } from './events.ts'
import { isDid } from './primitives.ts'
import { coerced } from './schema.ts'
import { actorProfileSchema } from './venues.ts'

export const activityKindSchema = z
  .enum(ACTIVITY_KINDS)
  .meta({ id: 'ActivityKind', example: 'going' })

// `at` is the record's own createdAt, so a backfill lands in the past. `rkey`
// and `text` exist only on posted entries.
export const activityEntrySchema = z
  .object({
    kind: activityKindSchema,
    uri: z.string(),
    at: z.string(),
    actor: z.string(),
    rkey: z.string().optional(),
    text: z.string().optional(),
  })
  .meta({ id: 'ActivityEntry' })

export type ActivityEntry = z.infer<typeof activityEntrySchema>

// Name and avatar only: a page resolves many of these into the landing HTML.
export const activityActorProfileSchema = actorProfileSchema
  .pick({ handle: true, displayName: true, avatar: true })
  .meta({ id: 'ActivityActorProfile' })

export type ActivityActorProfile = z.infer<typeof activityActorProfileSchema>

// Null profile when the DID didn't resolve.
export const activityActorSchema = z
  .object({
    did: z.string(),
    profile: activityActorProfileSchema.nullable(),
  })
  .meta({ id: 'ActivityActor' })

export type ActivityActor = z.infer<typeof activityActorSchema>

// `actors` is capped at CARD_NAME_SLOTS; the count in a phrase comes from
// `total`, never from `actors.length`.
export const activityLineSchema = z
  .object({
    kind: activityKindSchema,
    actors: z.array(activityActorSchema),
    total: z.number(),
  })
  .meta({ id: 'ActivityLine' })

export type ActivityLine = z.infer<typeof activityLineSchema>

// RSVPs collapse into one card per event; posts stay one card per actor.
// `entry` is the newest entry: read `lines` for who did what.
export const activityItemSchema = z
  .object({
    entry: activityEntrySchema,
    event: cardEventSchema,
    lines: z.array(activityLineSchema),
  })
  .meta({ id: 'ActivityItem' })

export type ActivityItem = z.infer<typeof activityItemSchema>

export const activityPayloadSchema = z
  .object({
    signedIn: z.boolean(),
    items: z.array(activityItemSchema),
    degraded: z.boolean(),
  })
  .meta({ id: 'ActivityPayload' })

export type ActivityPayload = z.infer<typeof activityPayloadSchema>

export const accountRefSchema = z
  .object({ did: z.string().refine(isDid, 'invalid account ref') })
  .meta({ id: 'AccountRef', example: { did: 'did:plc:abc123' } })

export type AccountRef = z.infer<typeof accountRefSchema>

export const accountRefInputSchema = coerced(
  (data) => ({ did: data.did }),
  accountRefSchema,
)
