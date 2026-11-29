import * as z from 'zod'
import { activityPayloadSchema } from './activity.ts'
import type { BOOKMARK_COLLECTION, FOLLOW_COLLECTION } from './constants.ts'
import { FEED_REASONS } from './constants.ts'
import { cardEventSchema } from './events.ts'
import { cleanParam } from './primitives.ts'
import { coerced } from './schema.ts'

export type BookmarkRecord = {
  $type: typeof BOOKMARK_COLLECTION
  subject: string
  createdAt: string
}

export type FollowRecord = {
  $type: typeof FOLLOW_COLLECTION
  subject: string
  createdAt: string
}

export const saveInputSchema = z
  .object({
    did: z.string().min(1),
    rkey: z.string().min(1),
    saved: z.boolean(),
  })
  .meta({ id: 'SaveInput' })

export type SaveInput = z.infer<typeof saveInputSchema>

export const saveInputInputSchema = coerced(
  (data) => ({
    did: typeof data.did === 'string' ? data.did.trim() : '',
    rkey: typeof data.rkey === 'string' ? data.rkey.trim() : '',
    saved: data.saved,
  }),
  saveInputSchema,
)

export const followInputSchema = z
  .object({ did: z.string().min(1), following: z.boolean() })
  .meta({ id: 'FollowInput' })

export type FollowInput = z.infer<typeof followInputSchema>

export const followInputInputSchema = coerced(
  (data) => ({
    did: typeof data.did === 'string' ? data.did.trim() : '',
    following: data.following,
  }),
  followInputSchema,
)

export const earlierInputSchema = z
  .object({ cursor: z.string().optional() })
  .meta({ id: 'EarlierInput' })

export type EarlierInput = z.infer<typeof earlierInputSchema>

// Nullish input is the first page, not a bad request.
export const earlierInputInputSchema = z.pipe(
  z
    .looseObject({})
    .nullish()
    .transform((data): EarlierInput => {
      const cursor = data ? cleanParam(data.cursor) : undefined
      // Junk degrades to the first page rather than failing the read.
      return cursor === undefined ? {} : { cursor }
    }),
  earlierInputSchema,
)

export const claimedVenueSchema = z
  .object({ did: z.string(), name: z.string().nullable() })
  .meta({ id: 'ClaimedVenue' })

export type ClaimedVenue = z.infer<typeof claimedVenueSchema>

export const savedPayloadSchema = z
  .object({
    signedIn: z.boolean(),
    did: z.string().optional(),
    items: z.array(cardEventSchema),
    unavailable: z.number(),
    /** False when `items` is only a prefix of the viewer's bookmarks. */
    complete: z.boolean(),
    claimedVenues: z.array(claimedVenueSchema),
    degraded: z.boolean(),
  })
  .meta({ id: 'SavedPayload' })

export type SavedPayload = z.infer<typeof savedPayloadSchema>

export const feedReasonSchema = z.enum(FEED_REASONS).meta({ id: 'FeedReason' })

export const feedEventSchema = z
  .object({ event: cardEventSchema, reasons: z.array(feedReasonSchema) })
  .meta({ id: 'FeedEvent' })

export type FeedEvent = z.infer<typeof feedEventSchema>

export const feedPayloadSchema = z
  .object({
    signedIn: z.boolean(),
    // Unlike `degraded`, the feed still carries saved events and followed venues.
    friendsDegraded: z.boolean(),
    did: z.string().optional(),
    items: z.array(feedEventSchema),
    followedDids: z.array(z.string()),
    // Narrower than `knownVenueDids`: publishing is not a claim of identity.
    claimedVenues: z.array(claimedVenueSchema),
    degraded: z.boolean(),
  })
  .meta({ id: 'FeedPayload' })

export type FeedPayload = z.infer<typeof feedPayloadSchema>

export const forYouPayloadSchema = z
  .object({
    feed: feedPayloadSchema,
    activity: activityPayloadSchema,
    modes: z.array(z.string()),
    // `feed.items` stops at each venue's soonest events.
    topics: z.array(z.string()),
  })
  .meta({ id: 'ForYouPayload' })

export type ForYouPayload = z.infer<typeof forYouPayloadSchema>

export const earlierFeedPayloadSchema = z
  .object({
    signedIn: z.boolean(),
    did: z.string().optional(),
    items: z.array(feedEventSchema),
    // Carries the first page's pinned clock, so a scroll session cannot skip or repeat.
    nextCursor: z.string().nullable(),
    claimedVenues: z.array(claimedVenueSchema),
    degraded: z.boolean(),
  })
  .meta({ id: 'EarlierFeedPayload' })

export type EarlierFeedPayload = z.infer<typeof earlierFeedPayloadSchema>
