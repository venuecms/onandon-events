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

// Stored in the auth KV, not the viewer's repo: these are preferences about
// this app's feed, not portable social data.
export const discoveryPrefsSchema = z
  .object({
    region: savedRegionSchema.nullable(),
    interests: z.array(z.string()).max(MAX_INTERESTS),
  })
  .meta({ id: 'DiscoveryPrefs' })

export type DiscoveryPrefs = z.infer<typeof discoveryPrefsSchema>

const MAX_INTERESTS_INPUT = 100

// Normalized through the client's own gates, so a forged request stores
// nothing the UI couldn't produce.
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

// `interests: null` is "no opinion" (a device cannot tell never-picked from
// picked-elsewhere); an explicit [] still clears.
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
  // The DIDs the card displayed, so the viewer follows exactly what they saw;
  // the handler still verifies each.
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

// Unreadable is "no region", not a bad request: a stale device value must not
// fail a public rail.
export const followSuggestionsInputInputSchema = z.pipe(
  z.unknown().transform((input): FollowSuggestionsInput => ({
    region: isRecord(input) ? parseRegion(input.region) : null,
  })),
  followSuggestionsInputSchema,
)

// Flat params: the structured schema above would silently read a query as
// having no region. `city` is omitted because it changes no answer.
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
    // Narrower than "the index knows this publisher", true of every pack entry.
    claimed: z.boolean(),
  })
  .meta({ id: 'StarterPackVenue' })

export type StarterPackVenue = z.infer<typeof starterPackVenueSchema>

/** `label` is null when only the DID identifies the publisher; the row still renders. */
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
 * The same for every viewer; the client subtracts its own follows. `degraded`
 * is a failed read, not an empty network.
 */
export const followSuggestionsDataSchema = z
  .object({
    suggestions: z.array(followSuggestionSchema),
    degraded: z.boolean(),
  })
  .meta({ id: 'FollowSuggestionsData' })

export type FollowSuggestionsData = z.infer<typeof followSuggestionsDataSchema>

/** `prefs` is null when signed out, never saved, or unreadable; the client never writes empties back. */
export const onboardingViewerSchema = z
  .object({
    signedIn: z.boolean(),
    followedDids: z.array(z.string()),
    prefs: discoveryPrefsSchema.nullable(),
  })
  .meta({ id: 'OnboardingViewer' })

export type OnboardingViewer = z.infer<typeof onboardingViewerSchema>

/** Catalog keys, not words: this payload is cached across languages. */
export const starterPackSchema = z
  .object({
    slug: z.string(),
    titleKey: z.string(),
    descriptionKey: z.string(),
    venues: z.array(starterPackVenueSchema),
  })
  .meta({ id: 'StarterPack' })

export type StarterPack = z.infer<typeof starterPackSchema>

/** The same for every viewer, so it caches. Cities survive `degraded`: they are curated. */
export const onboardingCatalogSchema = z
  .object({
    packs: z.array(starterPackSchema),
    interestOptions: z.array(facetOptionSchema),
    cityOptions: z.array(facetOptionSchema),
    degraded: z.boolean(),
  })
  .meta({ id: 'OnboardingCatalog' })

export type OnboardingCatalog = z.infer<typeof onboardingCatalogSchema>
