import { createRoute } from '@hono/zod-openapi'
import {
  emptyInputSchema,
  followSuggestionsDataSchema,
  followSuggestionsQueryInputSchema,
  gridCoord,
  onboardingCatalogSchema,
  regionFromQuery,
} from '@onandon/events-contracts'
import { cache } from '@onandon/events-core/cache'
import { loadFollowCandidateRows } from '@onandon/events-core/events/store'
import {
  loadOnboardingCatalog,
  worthKeeping,
} from '@onandon/events-core/onboarding/catalog'
import {
  FOLLOW_CANDIDATE_CAP,
  PUBLIC_SUGGESTION_POOL,
  rankFollowCandidates,
} from '@onandon/events-core/onboarding/suggestions'
import { fetchActorProfiles } from '@onandon/events-core/venues/appview'
import { loadVenueLabels } from '@onandon/events-core/venues/label'
import { publicCache } from '../cache-policy.ts'
import { PUBLIC } from '../security.ts'
import type { RouteHandler } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

export const onboardingRoute = createRoute({
  method: 'get',
  path: '/v1/onboarding',
  tags: ['onboarding'],
  security: PUBLIC,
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

export const onboardingHandler: RouteHandler<
  typeof onboardingRoute,
  ApiEnv
> = async (c) => {
  const catalog = await loadOnboardingCatalog()
  // A cold index may fill seconds from now; the edge must not hold "no packs" longer than the store window does.
  if (worthKeeping(catalog)) c.var.cachePublicly()
  return c.json(catalog, 200)
}

export const followSuggestionsRoute = createRoute({
  method: 'get',
  path: '/v1/onboarding/follow-suggestions',
  tags: ['onboarding'],
  security: PUBLIC,
  summary: 'Venue accounts worth following, nearest first',
  middleware: [publicCache()] as const,
  // Flat `lat`/`lng`/`city`: a query string can't carry the nested region. A meaningless coordinate is no region, not a 400.
  request: { query: followSuggestionsQueryInputSchema },
  responses: {
    200: {
      description:
        'The ranked rail. `degraded` is a read that failed, as opposed to a network with nothing in it',
      content: { 'application/json': { schema: followSuggestionsDataSchema } },
    },
  },
})

// The ranked list is the same for every viewer; filtering it for one happens client-side, outside any cache.
export const followSuggestionsHandler: RouteHandler<
  typeof followSuggestionsRoute,
  ApiEnv
> = async (c) => {
  const region = regionFromQuery(c.req.valid('query'))
  // Gridded before the read, not after: the ranking is cached under this point,
  // and an ungridded one is a list of its own per jittered metre.
  const near = region
    ? { lat: gridCoord(region.lat), lng: gridCoord(region.lng) }
    : null
  try {
    const candidates = await cache({
      type: 'followCandidates',
      params: [near],
      keep: (found) => found.length > 0,
      fetch: () => loadFollowCandidateRows(near, FOLLOW_CANDIDATE_CAP),
    })
    // The signed-out ranking; the pool is wider because the client subtracts its own follows.
    const ranked = rankFollowCandidates(
      candidates,
      [],
      '',
      PUBLIC_SUGGESTION_POOL,
    )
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
    if (suggestions.length > 0) c.var.cachePublicly()
    return c.json({ suggestions, degraded: false }, 200)
  } catch (error) {
    // Degrades: the page works without the rail.
    console.error('follow suggestions failed', error)
    return c.json({ suggestions: [], degraded: true }, 200)
  }
}
