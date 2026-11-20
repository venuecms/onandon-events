import * as z from 'zod'
import { facetOptionSchema } from './events.ts'
import {
  isDid,
  isRecord,
  MAX_INTERESTS,
  numberParam,
  parseInterests,
  parseRegion,
} from './primitives.ts'
import type { SavedRegion } from './primitives.ts'
import { MAX_PACK_VENUES } from './constants.ts'
import { coerced, reject } from './schema.ts'
import type { CoerceCtx } from './schema.ts'

export type { SavedRegion } from './primitives.ts'

// The region the viewer picked during onboarding, as the feed's geo params.
// Rounded and bounds-checked by parseRegion, which is the one gate both
// localStorage and this input pass through.
export const savedRegionSchema = z
  .object({
    lat: z.number(),
    lng: z.number(),
    city: z.string().optional(),
  })
  .meta({
    id: 'SavedRegion',
    example: { lat: 59.3293, lng: 18.0686, city: 'Stockholm' },
  })

// Discovery preferences saved to the account: the region and interests the
// viewer picked during onboarding. localStorage already keeps them on the
// device (see first-run.ts); this copy is what lets the picks survive a new
// device or browser. Stored app-side in the auth KV rather than the viewer's
// repo: these are preferences about *this app's* feed, not portable social
// data like follows.
export const discoveryPrefsSchema = z
  .object({
    region: savedRegionSchema.nullable(),
    interests: z.array(z.string()).max(MAX_INTERESTS),
  })
  .meta({ id: 'DiscoveryPrefs' })

export type DiscoveryPrefs = z.infer<typeof discoveryPrefsSchema>

// Bounds the array walk on a public endpoint; the UI can only ever submit
// MAX_INTERESTS picks, so anything near this limit is a forged payload.
const MAX_INTERESTS_INPUT = 100

// Server fns are public endpoints: the payload is normalized through the same
// gates the client applies (parseRegion, normalizeInterests), so a forged
// request can store nothing the UI couldn't have produced.
function coerceDiscoveryPrefs(
  data: Record<string, unknown>,
  ctx: CoerceCtx,
): DiscoveryPrefs {
  if (!Array.isArray(data.interests)) {
    return reject(ctx, 'interests are required')
  }
  if (data.interests.length > MAX_INTERESTS_INPUT) {
    return reject(ctx, 'too many interests')
  }
  const interests = parseInterests(data.interests)
  if (interests === null) return reject(ctx, 'interests must be strings')
  return {
    region: data.region === null ? null : parseRegion(data.region),
    interests,
  }
}

export const discoveryPrefsInputSchema = coerced(
  coerceDiscoveryPrefs,
  discoveryPrefsSchema,
)

// What a save may carry since the welcome screen lost its interests picker
// (VEN-1068): `interests: null` is "no opinion" — a device with nothing in
// localStorage cannot tell "never picked" from "picked on another device",
// and no UI can re-enter a wiped list — while an explicit [] stays a clear,
// so a future editor can still empty the account copy through the same
// endpoint. The region stays a plain write: the screen still edits it, and a
// stale copy is one tap to restore.
export const discoveryPrefsPatchSchema = z
  .object({
    region: savedRegionSchema.nullable(),
    interests: z.array(z.string()).max(MAX_INTERESTS).nullable(),
  })
  .meta({ id: 'DiscoveryPrefsPatch' })

export type DiscoveryPrefsPatch = z.infer<typeof discoveryPrefsPatchSchema>

export const discoveryPrefsPatchInputSchema = coerced((data, ctx) => {
  if (data.interests === null || data.interests === undefined) {
    return {
      region: data.region === null ? null : parseRegion(data.region),
      interests: null,
    }
  }
  return coerceDiscoveryPrefs(data, ctx)
}, discoveryPrefsPatchSchema)

export const followPackInputSchema = z
  .object({
    dids: z.array(z.string().refine(isDid)).min(1).max(MAX_PACK_VENUES),
  })
  .meta({ id: 'FollowPackInput' })

export type FollowPackInput = z.infer<typeof followPackInputSchema>

export const followPackInputInputSchema = coerced((data, ctx) => {
  // The client sends the DIDs its pack card displayed, so the viewer follows
  // exactly what they saw: a re-resolution here could follow publishers the
  // index ranked up after the card rendered. The handler still verifies each
  // DID.
  if (!Array.isArray(data.dids)) return reject(ctx, 'dids are required')
  const dids = [
    ...new Set(
      data.dids.filter((d): d is string => typeof d === 'string' && isDid(d)),
    ),
  ]
  if (dids.length === 0) return reject(ctx, 'dids are required')
  if (dids.length > MAX_PACK_VENUES) return reject(ctx, 'too many venues')
  return { dids }
}, followPackInputSchema)

export const followSuggestionsInputSchema = z
  .object({ region: savedRegionSchema.nullable() })
  .meta({ id: 'FollowSuggestionsInput' })

export type FollowSuggestionsInput = z.infer<
  typeof followSuggestionsInputSchema
>

// The device's region comes from localStorage, so it is viewer input:
// parseRegion bounds and rounds it, which is also what keeps the cache keys
// few. Anything unreadable is "no region" rather than a bad request — this
// reads a public rail, and a stale device value must not fail the page.
export const followSuggestionsInputInputSchema = z.pipe(
  z.unknown().transform((input): FollowSuggestionsInput => ({
    region: isRecord(input) ? parseRegion(input.region) : null,
  })),
  followSuggestionsInputSchema,
)

// The same input as a query string carries it: flat params, because a nested
// object has no encoding a URL and an OpenAPI parameter agree on. The schema
// above reads `region` as a member of a structured payload, so a route
// validating a query with it would read every request as having no region at
// all — and silently, since no region is a legitimate answer.
//
// Coordinates only. The region's `city` is display-only everywhere it travels,
// and the rail reads nothing but the point, so publishing it here would be a
// parameter that changes no answer.
export const followSuggestionsQuerySchema = z
  .object({
    lat: z.number().optional(),
    lng: z.number().optional(),
  })
  .meta({
    id: 'FollowSuggestionsQuery',
    example: { lat: 59.3293, lng: 18.0686 },
  })

export type FollowSuggestionsQuery = z.infer<
  typeof followSuggestionsQuerySchema
>

export const followSuggestionsQueryInputSchema = coerced(
  (data) => ({ lat: numberParam(data.lat), lng: numberParam(data.lng) }),
  followSuggestionsQuerySchema,
)

// The region those params describe, through the same gate the structured
// input passes: coordinates outside WGS84, the 0,0 sentinel, or a missing half
// are "no region" rather than a bad request.
export function regionFromQuery(
  query: FollowSuggestionsQuery,
): SavedRegion | null {
  return parseRegion(query)
}

export const starterPackVenueSchema = z
  .object({
    did: z.string(),
    label: z.string().nullable(),
    eventCount: z.number(),
    // Whether the repo claimed its venue page, so the rows that offer it can
    // draw a verified tick (VEN-1032). Narrower than "the index knows this
    // publisher", which is true of everything in a pack by construction.
    claimed: z.boolean(),
  })
  .meta({ id: 'StarterPackVenue' })

export type StarterPackVenue = z.infer<typeof starterPackVenueSchema>

/**
 * One suggestion row. `label` is null when nothing but the DID identifies the
 * publisher, which the rail renders as a shortened DID rather than dropping —
 * a venue with no resolvable name is still followable, and silently hiding it
 * would make the rail shorter for no reason the viewer can see.
 */
export const followSuggestionSchema = z
  .object({
    did: z.string(),
    label: z.string().nullable(),
    avatar: z.string().nullable(),
    city: z.string().nullable(),
  })
  .meta({ id: 'FollowSuggestion' })

export type FollowSuggestion = z.infer<typeof followSuggestionSchema>

/**
 * The ranked rail itself. Separate from the payload below for the reason
 * MapEventsData is separate from MapEventsPayload: this half is the same for
 * every viewer and may be shared, while `signedIn` is a fact about who asked.
 *
 * `degraded` is a read that failed rather than a network with nothing in it —
 * the rail offers a retry for one and an empty state for the other.
 */
export const followSuggestionsDataSchema = z
  .object({
    suggestions: z.array(followSuggestionSchema),
    degraded: z.boolean(),
  })
  .meta({ id: 'FollowSuggestionsData' })

export type FollowSuggestionsData = z.infer<typeof followSuggestionsDataSchema>

export const followSuggestionsPayloadSchema = followSuggestionsDataSchema
  .extend({ signedIn: z.boolean() })
  .meta({ id: 'FollowSuggestionsPayload' })

export type FollowSuggestionsPayload = z.infer<
  typeof followSuggestionsPayloadSchema
>

/**
 * Who is asking, as the welcome screen and the discovery rail need them: the
 * other half of the catalog below, which is public and cached.
 *
 * `followedDids` is the account's follow list at read time, so a pack card can
 * say "Following" instead of re-offering a no-op; a flaky viewer PDS degrades
 * it to `[]` rather than flagging the payload, because it is decoration on a
 * public page. `prefs` is null when signed out, never saved, or unreadable —
 * the client never writes empties back over the account, so collapsing the
 * three is safe.
 */
export const onboardingViewerSchema = z
  .object({
    signedIn: z.boolean(),
    followedDids: z.array(z.string()),
    prefs: discoveryPrefsSchema.nullable(),
  })
  .meta({ id: 'OnboardingViewer' })

export type OnboardingViewer = z.infer<typeof onboardingViewerSchema>

/**
 * One starter pack as the onboarding payload ships it. The keys are catalog
 * keys rather than words: this payload is cached and shared across languages,
 * so a translated title would be written into a shared entry under one
 * viewer's language (see @atoll/core/onboarding/packs). The wire type is a
 * plain string — which key strings are valid is apps/web's catalog to say.
 */
export const starterPackSchema = z
  .object({
    slug: z.string(),
    titleKey: z.string(),
    descriptionKey: z.string(),
    venues: z.array(starterPackVenueSchema),
  })
  .meta({ id: 'StarterPack' })

export type StarterPack = z.infer<typeof starterPackSchema>

/**
 * The half of the welcome screen that comes off the event store — the same
 * bytes for every viewer, so it is the half that caches. Who is asking (their
 * follows, their saved preferences) is a separate read.
 *
 * `degraded` means the store or the pack resolution failed; the cities survive
 * it either way, because they are curated rather than scanned.
 */
export const onboardingCatalogSchema = z
  .object({
    packs: z.array(starterPackSchema),
    interestOptions: z.array(facetOptionSchema),
    cityOptions: z.array(facetOptionSchema),
    degraded: z.boolean(),
  })
  .meta({ id: 'OnboardingCatalog' })

export type OnboardingCatalog = z.infer<typeof onboardingCatalogSchema>
