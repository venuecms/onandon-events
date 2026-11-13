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

// Nullish input is a page with no cursor, not a bad request: this is the
// second half of a feed the client asks for with no arguments at all.
export const earlierInputInputSchema = z.pipe(
  z
    .looseObject({})
    .nullish()
    .transform((data): EarlierInput => {
      const cursor = data ? cleanParam(data.cursor) : undefined
      // cleanParam, like the other cursor validators: junk degrades to the
      // first page rather than failing the read.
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
    /**
     * False means `items` is a prefix of the viewer's bookmarks, so neither it
     * nor `unavailable` is the whole story and the page has to stop claiming
     * it is.
     */
    complete: z.boolean(),
    // Pairs rather than a Map, because this crosses the API boundary as JSON.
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
    // Separate from `degraded`, which means the feed has nothing at all: this
    // one still carries saved events and followed venues.
    friendsDegraded: z.boolean(),
    did: z.string().optional(),
    // The upcoming half when this payload is fetchForYou's, the whole feed
    // when it is fetchForYouFiltered's, whose filter already caps what it
    // reads.
    items: z.array(feedEventSchema),
    // The one consumer left is DiscoveryRail, which subtracts it so the rail
    // never offers a venue the viewer already follows.
    followedDids: z.array(z.string()),
    // Publishing into the index is not a claim about who you are, so this is
    // narrower than `knownVenueDids`.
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
    // Read for themselves, because `feed.items` stops at each venue's soonest
    // events.
    topics: z.array(z.string()),
  })
  .meta({ id: 'ForYouPayload' })

export type ForYouPayload = z.infer<typeof forYouPayloadSchema>

export const earlierFeedPayloadSchema = z
  .object({
    signedIn: z.boolean(),
    did: z.string().optional(),
    items: z.array(feedEventSchema),
    // Carries the first page's pinned clock (see FeedCursor), so one scroll
    // session cannot skip or repeat an event whose start passes mid-session.
    nextCursor: z.string().nullable(),
    claimedVenues: z.array(claimedVenueSchema),
    degraded: z.boolean(),
  })
  .meta({ id: 'EarlierFeedPayload' })

export type EarlierFeedPayload = z.infer<typeof earlierFeedPayloadSchema>
