import * as z from 'zod'
import { ACTIVITY_KINDS } from './constants.ts'
import { cardEventSchema } from './events.ts'
import { isDid } from './primitives.ts'
import { coerced } from './schema.ts'
import { actorProfileSchema } from './venues.ts'

// Activity kinds — all of them people-actions (VEN-869): going/interested
// derive from community.lexicon.calendar.rsvp records across the network
// (VEN-840); posted derives from app.bsky.feed.post records whose embed
// quotes an indexed event (VEN-867). There is no distinct "invite" kind: no
// invite lexicon has network adoption, so an invite IS a post quoting the
// event — one kind covers both.
export const activityKindSchema = z
  .enum(ACTIVITY_KINDS)
  .meta({ id: 'ActivityKind', example: 'going' })

// One entry in the activity log. `at` orders the feed: the record's own
// createdAt (so a backfilled historical repo lands in the past, not at the
// top). `actor` is the DID behind the entry — who RSVPed or posted. `rkey`
// and `text` exist only on posted entries: the rkey identifies the quoting
// post record, which is the entry's identity in the log, and the text is its
// snippet.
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

// The only part of a resolved identity a card can use: a name and an avatar.
// ActorProfile also carries a description, and a page resolves up to
// ACTIVITY_LIMIT * CARD_NAME_SLOTS of them — shipping that into the landing
// page's HTML would be bytes a viewer downloads and never sees.
export const activityActorProfileSchema = actorProfileSchema
  .pick({ handle: true, displayName: true, avatar: true })
  .meta({ id: 'ActivityActorProfile' })

export type ActivityActorProfile = z.infer<typeof activityActorProfileSchema>

// One person on a card. Null profile when the appview couldn't resolve the
// DID — the phrase says "Someone" rather than printing a DID.
export const activityActorSchema = z
  .object({
    did: z.string(),
    profile: activityActorProfileSchema.nullable(),
  })
  .meta({ id: 'ActivityActor' })

export type ActivityActor = z.infer<typeof activityActorSchema>

// One kind's worth of people on a card: "44 going…". A card for an event
// three people are going to and one is interested in has two of these, going
// first.
//
// `total` is how many people the line is about; `actors` is the subset whose
// identity the page resolved, capped at CARD_NAME_SLOTS per card. They differ
// on purpose — an event 400 people are going to says so exactly while only a
// few profiles were fetched or serialized — so the count in a phrase comes
// from `total`, never from `actors.length`.
export const activityLineSchema = z
  .object({
    kind: activityKindSchema,
    actors: z.array(activityActorSchema),
    total: z.number(),
  })
  .meta({ id: 'ActivityLine' })

export type ActivityLine = z.infer<typeof activityLineSchema>

// One card in the feed. Since VEN-1017 a card is an event, not an entry: all
// the RSVPs for one event collapse into a single card whose `lines` list
// everyone, so a popular event appears once instead of repeating the same
// quoted event down the column. Posts are the exception and stay one card per
// actor — each carries its own words, which one shared card could only render
// by nesting a card inside a card.
//
// `entry` is the card's newest entry: it orders the card in the feed, and on a
// post card it is also the post's own text and rkey. Read `lines` for who did
// what — `entry.kind` is only the newest person's.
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

// Junk params must be rejected here, not surface downstream: the DID is fed
// into store lookups, and the event page gates its column on the same isDid
// charset check the venue route 404s on.
export const accountRefInputSchema = coerced(
  (data) => ({ did: data.did }),
  accountRefSchema,
)
