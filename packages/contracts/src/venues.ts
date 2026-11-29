import * as z from 'zod'
import {
  cardEventSchema,
  coercePageRequest,
  eventLocationSchema,
  pageRequestSchema,
} from './events.ts'
import type { VENUE_PROFILE_COLLECTION } from './constants.ts'
import { PRESENCE_FIELD_MAX } from './constants.ts'
import { venuePostSchema } from './posts.ts'
import { cleanStr, isDid, safeHref } from './primitives.ts'
import { coerced, reject } from './schema.ts'

export const venuePresenceSchema = z
  .object({
    name: z.string().max(PRESENCE_FIELD_MAX.name).optional(),
    description: z.string().max(PRESENCE_FIELD_MAX.description).optional(),
    url: z.string().max(PRESENCE_FIELD_MAX.url).optional(),
  })
  .meta({ id: 'VenuePresence', example: { name: 'Fylkingen' } })

export type VenuePresence = z.infer<typeof venuePresenceSchema>

export type VenuePresenceRecord = VenuePresence & {
  $type: typeof VENUE_PROFILE_COLLECTION
  createdAt: string
}

export const actorProfileSchema = z
  .object({
    handle: z.string().optional(),
    displayName: z.string().optional(),
    avatar: z.string().optional(),
    description: z.string().optional(),
  })
  .meta({ id: 'ActorProfile' })

export type ActorProfile = z.infer<typeof actorProfileSchema>

// `degraded` is a failed appview read, not an account that posted nothing.
export const venueNewsPayloadSchema = z
  .object({ posts: z.array(venuePostSchema), degraded: z.boolean() })
  .meta({ id: 'VenueNewsPayload' })

export type VenueNewsPayload = z.infer<typeof venueNewsPayloadSchema>

export const venuePageViewerSchema = z
  .object({
    signedIn: z.boolean(),
    following: z.boolean(),
    isOwner: z.boolean(),
    // Resolved for the owner only; this response is session-scoped and never cached.
    ownerProfile: actorProfileSchema.nullable(),
  })
  .meta({ id: 'VenuePageViewer' })

export type VenuePageViewer = z.infer<typeof venuePageViewerSchema>

// The same bytes for every viewer and cached publicly: nothing session-dependent
// may join it (see VenuePageViewer).
export const venueProfilePayloadSchema = z
  .object({
    did: z.string(),
    // Not cached when false, so an event landing a moment later isn't answered
    // "unknown" from the edge.
    known: z.boolean(),
    profile: actorProfileSchema.nullable(),
    presence: venuePresenceSchema.nullable(),
    eventVenueName: z.string().nullable(),
    // Null when the events disagree or carry nothing.
    eventVenueSite: z.string().nullable(),
    eventVenueAddress: eventLocationSchema.nullable(),
  })
  .meta({ id: 'VenueProfilePayload' })

export type VenueProfilePayload = z.infer<typeof venueProfilePayloadSchema>

// Every VenueProfilePayload field a claim can change, so the owner's cache patch is total.
export const venueClaimResultSchema = z
  .object({
    presence: venuePresenceSchema.nullable(),
    eventVenueName: z.string().nullable(),
  })
  .meta({ id: 'VenueClaimResult' })

export type VenueClaimResult = z.infer<typeof venueClaimResultSchema>

export const venueEventsPayloadSchema = z
  .object({
    events: z.array(cardEventSchema),
    nextCursor: z.string().nullable(),
    matched: z.number(),
  })
  .meta({ id: 'VenueEventsPayload' })

export type VenueEventsPayload = z.infer<typeof venueEventsPayloadSchema>

export const venueLabelPayloadSchema = z
  .object({ label: z.string().nullable() })
  .meta({ id: 'VenueLabelPayload', example: { label: 'Fylkingen' } })

export type VenueLabelPayload = z.infer<typeof venueLabelPayloadSchema>

// The charset gate keeps separators and percent-escapes out of store keys and
// appview queries.
export const venueRefSchema = z
  .object({ did: z.string().refine(isDid, 'a venue DID is required') })
  .meta({ id: 'VenueRef', example: { did: 'did:plc:abc123' } })

export type VenueRef = z.infer<typeof venueRefSchema>

function coerceVenueRef(data: Record<string, unknown>): { did: string } {
  return { did: typeof data.did === 'string' ? data.did.trim() : '' }
}

export const venueRefInputSchema = coerced(coerceVenueRef, venueRefSchema)

export const venueEventsRequestSchema = venueRefSchema
  .extend(pageRequestSchema.shape)
  .meta({ id: 'VenueEventsRequest' })

export type VenueEventsRequest = z.infer<typeof venueEventsRequestSchema>

export const venueEventsRequestInputSchema = coerced(
  (data) => ({ ...coerceVenueRef(data), ...coercePageRequest(data) }),
  venueEventsRequestSchema,
)

export const claimInputSchema = z
  .object({
    did: z.string().refine(isDid, 'a venue DID is required'),
    presence: venuePresenceSchema,
  })
  .refine(
    ({ presence }) =>
      Boolean(presence.name || presence.description || presence.url),
    // An all-blank claim parses back to null: the page would read as unclaimed.
    'add a name, about, or link to claim this page',
  )
  .meta({ id: 'ClaimInput' })

export type ClaimInput = z.infer<typeof claimInputSchema>

// Blank is "not set"; a non-string or over-long value is rejected. Returns a
// verdict instead of calling `reject`, whose truthy abort sentinel would let
// the caller keep going past the first bad field.
type ClaimField =
  { ok: true; value: string | undefined } | { ok: false; message: string }

function claimField(value: unknown, label: string, max: number): ClaimField {
  if (value === undefined || value === null) {
    return { ok: true, value: undefined }
  }
  if (typeof value !== 'string') {
    return { ok: false, message: `${label} must be a string` }
  }
  const v = cleanStr(value)
  if (!v) return { ok: true, value: undefined }
  if (v.length > max) return { ok: false, message: `${label} is too long` }
  return { ok: true, value: v }
}

const CLAIM_FIELDS = [
  ['name', 'name'],
  ['description', 'about'],
  ['url', 'link'],
] as const satisfies ReadonlyArray<readonly [keyof VenuePresence, string]>

export const claimInputInputSchema = coerced((data, ctx) => {
  const presence: VenuePresence = {}
  for (const [key, label] of CLAIM_FIELDS) {
    const field = claimField(data[key], label, PRESENCE_FIELD_MAX[key])
    if (!field.ok) return reject(ctx, field.message)
    if (field.value) presence[key] = field.value
  }
  // Rendered as an anchor on a public page, so it passes the same scheme gate.
  if (presence.url && !safeHref(presence.url)) {
    return reject(ctx, 'link must be an http(s) URL')
  }
  if (!presence.name && !presence.description && !presence.url) {
    return reject(ctx, 'add a name, about, or link to claim this page')
  }
  return { ...coerceVenueRef(data), presence }
}, claimInputSchema)
