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

// The editable part of the venue's self-declared presence.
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

// Identity facts resolved from the public appview (app.bsky.actor.getProfile).
export const actorProfileSchema = z
  .object({
    handle: z.string().optional(),
    displayName: z.string().optional(),
    avatar: z.string().optional(),
    description: z.string().optional(),
  })
  .meta({ id: 'ActorProfile' })

export type ActorProfile = z.infer<typeof actorProfileSchema>

// The News rail's payload (VEN-1075). Degraded is a failed appview read as
// opposed to an account that posted nothing — the rail renders a retry hint
// for one and an empty state for the other, so the payload has to keep them
// apart.
export const venueNewsPayloadSchema = z
  .object({ posts: z.array(venuePostSchema), degraded: z.boolean() })
  .meta({ id: 'VenueNewsPayload' })

export type VenueNewsPayload = z.infer<typeof venueNewsPayloadSchema>

export const venuePageViewerSchema = z
  .object({
    signedIn: z.boolean(),
    following: z.boolean(),
    // The signed-in session's DID is the venue DID — the only control check
    // that needs no out-of-band verification.
    isOwner: z.boolean(),
    // The venue account's own appview identity, resolved for an owner and
    // nobody else. Asking about yourself is not a profile-lookup proxy, and
    // this response is session-scoped and never cached.
    ownerProfile: actorProfileSchema.nullable(),
  })
  .meta({ id: 'VenuePageViewer' })

export type VenuePageViewer = z.infer<typeof venuePageViewerSchema>

// The public half of a venue page: the same bytes for every viewer, so it
// lives in the shared query cache and carries a CDN cache-control alongside
// the other public reads (VEN-862). Nothing session-dependent may join it —
// see VenuePageViewer for the other half.
export const venueProfilePayloadSchema = z
  .object({
    did: z.string(),
    // False when the DID neither published events we indexed nor claimed a
    // presence here: not a venue this app knows. Nothing else is resolved in
    // that case, and the answer is not cached — an event landing a moment
    // later must not be answered "unknown" from the edge for the whole window.
    known: z.boolean(),
    profile: actorProfileSchema.nullable(),
    presence: venuePresenceSchema.nullable(),
    // Venue name derived from the DID's events, when they agree on one.
    eventVenueName: z.string().nullable(),
    // The venue's own site and street address, likewise event-derived. Null
    // whenever the events disagree or carry nothing — the page simply doesn't
    // show the line (VEN-1075).
    eventVenueSite: z.string().nullable(),
    eventVenueAddress: eventLocationSchema.nullable(),
  })
  .meta({ id: 'VenueProfilePayload' })

export type VenueProfilePayload = z.infer<typeof venueProfilePayloadSchema>

// What a claim write hands back, so the owner's cache patch is total rather
// than partial: both the fields of VenueProfilePayload a claim can change.
// The claim cannot change `profile` (the appview's own record) or `known`
// (claiming makes it true unconditionally).
export const venueClaimResultSchema = z
  .object({
    presence: venuePresenceSchema.nullable(),
    eventVenueName: z.string().nullable(),
  })
  .meta({ id: 'VenueClaimResult' })

export type VenueClaimResult = z.infer<typeof venueClaimResultSchema>

// One page of a venue's events, in the index feed's order and under the same
// keyset cursor — a repo's whole history was a megabyte of HTML (VEN-862).
export const venueEventsPayloadSchema = z
  .object({
    events: z.array(cardEventSchema),
    nextCursor: z.string().nullable(),
    // How many events this venue has indexed, across all pages.
    matched: z.number(),
  })
  .meta({ id: 'VenueEventsPayload' })

export type VenueEventsPayload = z.infer<typeof venueEventsPayloadSchema>

// The identity-only slice, for a caller that links to a venue and needs its
// label to name the same entity the link lands on (VEN-844). An object rather
// than a bare string so a later caller can ask for more identity without
// changing the shape of this response.
export const venueLabelPayloadSchema = z
  .object({ label: z.string().nullable() })
  .meta({ id: 'VenueLabelPayload', example: { label: 'Fylkingen' } })

export type VenueLabelPayload = z.infer<typeof venueLabelPayloadSchema>

// Rejecting non-DID strings up front keeps junk route params from turning
// into appview lookups, and the shared charset gate keeps separators and
// percent-escapes out of store keys and the appview query.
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
    // An all-blank claim would write a record that parses back to null — the
    // page would treat the venue as unclaimed (and 404 it when it has no
    // events) while the saved form claims success. Refuse it loudly instead.
    'add a name, about, or link to claim this page',
  )
  .meta({ id: 'ClaimInput' })

export type ClaimInput = z.infer<typeof claimInputSchema>

// A blank or absent field is "not set" rather than a bad request — the form
// submits every field every time — but a non-string is a forged payload, and
// an over-long value has to be rejected rather than truncated so the venue
// knows what was saved.
//
// Returns the verdict rather than calling `reject` itself, because the caller
// has to stop on the first bad field: `reject` returns zod's abort sentinel,
// which is a truthy object, so a field that kept going was assigned the
// sentinel as its value and every later field reported its own issue too — a
// numeric `url` came back as both "must be a string" and "must be an http(s)
// URL".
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
  // The link renders as an anchor on a public page, so it must pass the same
  // scheme gate as every other untrusted href — here it is rejected loudly
  // instead of dropped so the venue knows it didn't save.
  if (presence.url && !safeHref(presence.url)) {
    return reject(ctx, 'link must be an http(s) URL')
  }
  // Restated from claimInputSchema's refinement so the message a hand-built
  // claim gets back names what to do, not which predicate failed.
  if (!presence.name && !presence.description && !presence.url) {
    return reject(ctx, 'add a name, about, or link to claim this page')
  }
  return { ...coerceVenueRef(data), presence }
}, claimInputSchema)
