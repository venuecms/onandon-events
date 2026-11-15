import { createRoute } from '@hono/zod-openapi'
import {
  emptyInputSchema,
  followSuggestionsDataSchema,
  followSuggestionsInputInputSchema,
  onboardingCatalogSchema,
} from '@atoll/contracts'
import { cache } from '@atoll/core/cache'
import {
  DEFAULT_CITIES,
  cityOptionsForQuery,
  defaultCityOptions,
} from '@atoll/core/events/cities'
import { collectFacetOptions } from '@atoll/core/events/filter'
import { ensureFresh } from '@atoll/core/events/jetstream'
import {
  didsWithExtras,
  facetCandidateEvents,
  loadFollowCandidateRows,
} from '@atoll/core/events/store'
import {
  publisherDids,
  resolvePacks,
  sidecarVenueEvents,
} from '@atoll/core/onboarding/packs'
import {
  FOLLOW_CANDIDATE_CAP,
  rankFollowCandidates,
} from '@atoll/core/onboarding/suggestions'
import { fetchActorProfiles } from '@atoll/core/venues/appview'
import { loadVenueLabels } from '@atoll/core/venues/label'
import { claimedVenueNames } from '@atoll/core/venues/presence'
import { publicCache } from '../cache-policy.ts'
import { problemSchema } from '../errors.ts'
import type {
  LeanEvent,
  OnboardingCatalog,
  StarterPack,
  StarterPackVenue,
} from '@atoll/contracts'
import type { RouteHandler } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

const PROBLEM = { 'application/problem+json': { schema: problemSchema } }

// Interest options no longer render on /welcome; their consumer is the
// discovery rail's signed-out topic cloud. Enough to feel like a choice, few
// enough to stay a couple of rows of chips.
const INTEREST_OPTION_LIMIT = 12
// Both halves of step 1's list: the curated cities, and this many of the
// index's own localities under them. Derived rather than fixed, so growing
// DEFAULT_CITIES cannot squeeze the index's half out of a step with no search
// box.
const EXTRA_CITY_OPTIONS = 4
const CITY_OPTION_LIMIT = DEFAULT_CITIES.length + EXTRA_CITY_OPTIONS
// The browse slice packs and pickers are computed from — the same bound the
// facet endpoint uses. Feed-ordered, so this is the current window of the
// network, which is also what the packs promise.
const ONBOARDING_SCAN_CAP = 1000

export const onboardingRoute = createRoute({
  method: 'get',
  path: '/v1/onboarding',
  tags: ['onboarding'],
  summary: "The welcome screen's starter packs, interests and cities",
  middleware: [publicCache()] as const,
  request: { query: emptyInputSchema },
  responses: {
    200: {
      description:
        'The store-derived half of the welcome screen. Who is asking — their follows, their saved picks — is a separate read',
      content: { 'application/json': { schema: onboardingCatalogSchema } },
    },
  },
})

// Anything at all rather than packs specifically: the sidecar gate can empty
// them, and left on packs alone that legitimate answer would never be kept.
// Still not a payload with nothing in it, which is what a cold index answers.
// Only the two store-derived fields count — the cities are curated and never
// empty, so including them would make this `!degraded`.
function worthKeeping({
  degraded,
  packs,
  interestOptions,
}: OnboardingCatalog): boolean {
  return !degraded && (packs.length > 0 || interestOptions.length > 0)
}

export const onboardingHandler: RouteHandler<
  typeof onboardingRoute,
  ApiEnv
> = async (c) => {
  const catalog = await cache({
    type: 'onboarding',
    fetch: storeFields,
    keep: worthKeeping,
  })
  // The same predicate, because the two windows answer the same question: a
  // cold index is one ingestion may fill seconds from now, and the edge would
  // hold "no packs, no interests" for longer than the store window refuses to.
  if (worthKeeping(catalog)) c.var.cachePublicly()
  return c.json(catalog, 200)
}

async function storeFields(): Promise<OnboardingCatalog> {
  let events: LeanEvent[]
  try {
    await ensureFresh()
    events = await facetCandidateEvents('', ONBOARDING_SCAN_CAP)
  } catch (error) {
    // A flaky store degrades the screen to its static shell instead of
    // failing the request. Step 1 survives it whole: its cities are curated.
    console.error('onboarding store read failed', error)
    return {
      packs: [],
      interestOptions: [],
      cityOptions: defaultCityOptions(DEFAULT_CITIES.length),
      degraded: true,
    }
  }
  // The facet pickers need only the events already in hand; the packs
  // additionally touch the sidecar gate, presence and the appview. Caught
  // separately so a fault in any of those three empties the packs rather than
  // the city picker — and an empty-handed gate empties them honestly.
  let packs: StarterPack[] = []
  let degraded = false
  try {
    packs = await resolvePacksWithLabels(events)
  } catch (error) {
    console.error('onboarding pack resolution failed', error)
    degraded = true
  }
  return {
    packs,
    interestOptions: collectFacetOptions(
      events,
      'tag',
      '',
      INTEREST_OPTION_LIMIT,
    ),
    // Led by the curated list, like the header's picker: on the store's
    // localities alone, step 1's buttons were at the mercy of whoever
    // publishes most, and empty on a cold index. The index's own cities stay
    // offered underneath, because this step has no search box.
    cityOptions: cityOptionsForQuery(
      collectFacetOptions(events, 'city', '', CITY_OPTION_LIMIT),
      '',
      CITY_OPTION_LIMIT,
    ),
    degraded,
  }
}

async function resolvePacksWithLabels(
  events: LeanEvent[],
): Promise<StarterPack[]> {
  // Only accounts holding a venue sidecar are offerable, the gate the
  // signed-in Follow Suggestions apply, asked about this slice's own
  // publishers in one query.
  const sidecar = await didsWithExtras(publisherDids(events))
  const resolved = resolvePacks(sidecarVenueEvents(events, sidecar))
  const dids = resolved.flatMap((p) => p.refs.map((r) => r.did))
  // Packs overlap, so loadVenueLabels dedupes the DIDs, serves memo hits and
  // batches the reads. claimedVenueNames dedupes in the database, so the tick
  // rides alongside the label fan-out rather than behind it.
  const [labels, claimed] = await Promise.all([
    loadVenueLabels(dids),
    claimedVenueNames(dids),
  ])
  return resolved.map(({ def, refs }) => ({
    slug: def.slug,
    // Keys, not words — this payload is cached and shared across languages.
    titleKey: def.titleKey,
    descriptionKey: def.descriptionKey,
    venues: refs.map((ref): StarterPackVenue => ({
      ...ref,
      label: labels.get(ref.did) ?? null,
      claimed: claimed.has(ref.did),
    })),
  }))
}

export const followSuggestionsRoute = createRoute({
  method: 'get',
  path: '/v1/onboarding/follow-suggestions',
  tags: ['onboarding'],
  summary: 'Venue accounts worth following, nearest first',
  middleware: [publicCache()] as const,
  request: { query: followSuggestionsInputInputSchema },
  responses: {
    200: {
      description:
        'The ranked rail. `degraded` is a read that failed, as opposed to a network with nothing in it',
      content: { 'application/json': { schema: followSuggestionsDataSchema } },
    },
    400: { description: 'The region did not parse', content: PROBLEM },
  },
})

// The ranked list is the same for every viewer, which is what makes it
// shareable; who it is filtered for — the viewer's follows, the DID that
// scatters the unmeasured tail, the region saved to their account — stays out
// of it, and out of any cache.
export const followSuggestionsHandler: RouteHandler<
  typeof followSuggestionsRoute,
  ApiEnv
> = async (c) => {
  const { region } = c.req.valid('query')
  const near = region ? { lat: region.lat, lng: region.lng } : null
  try {
    const candidates = await cache({
      type: 'followCandidates',
      params: [near],
      keep: (found) => found.length > 0,
      fetch: () => loadFollowCandidateRows(near, FOLLOW_CANDIDATE_CAP),
    })
    // No follow list to skip and no viewer DID to scatter by — which is
    // exactly the ranking a signed-out viewer already gets.
    const ranked = rankFollowCandidates(candidates, [], '')
    const dids = ranked.map((candidate) => candidate.did)
    // One appview round trip for the avatars and the labels both.
    const profiles = await fetchActorProfiles(dids)
    const labels = await loadVenueLabels(dids, {
      fetchProfiles: () => Promise.resolve(profiles),
    })
    const suggestions = ranked.map(({ did, city }) => ({
      did,
      label: labels.get(did) ?? null,
      avatar: profiles.get(did)?.avatar ?? null,
      city,
    }))
    // Same rule as the rest: a rail with rows in it is worth holding, a rail
    // the store could not fill is not.
    if (suggestions.length > 0) c.var.cachePublicly()
    return c.json({ suggestions, degraded: false }, 200)
  } catch (error) {
    // Degrading rather than failing: the rail is one panel of a page that
    // works without it.
    console.error('follow suggestions failed', error)
    return c.json({ suggestions: [], degraded: true }, 200)
  }
}
