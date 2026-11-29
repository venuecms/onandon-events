import { createRoute } from '@hono/zod-openapi'
import {
  emptyInputSchema,
  followSuggestionsDataSchema,
  followSuggestionsQueryInputSchema,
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
import { RATE_LIMIT_PROBLEM } from './viewer-route.ts'

export const onboardingRoute = createRoute({
  method: 'get',
  path: '/v1/onboarding',
  tags: ['onboarding'],
  security: PUBLIC,
  summary: "The welcome screen's starter packs, interests and cities",
  middleware: [publicCache()] as const,
  request: { query: emptyInputSchema },
  responses: {
    ...RATE_LIMIT_PROBLEM,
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
  // The predicate the cache entry keeps on, because the two windows answer the
  // same question: a cold index is one ingestion may fill seconds from now,
  // and the edge would hold "no packs, no interests" for longer than the store
  // window refuses to.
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
  // Flat `lat`/`lng`/`city`, not the server fn's nested region: a query string
  // has no encoding for an object that an OpenAPI parameter also agrees on.
  // Coordinates that do not describe a place are no region rather than a bad
  // request, so there is no 400 to document — this reads a public rail, and a
  // stale device value must not fail the page.
  request: { query: followSuggestionsQueryInputSchema },
  responses: {
    ...RATE_LIMIT_PROBLEM,
    200: {
      description:
        'The ranked rail. `degraded` is a read that failed, as opposed to a network with nothing in it',
      content: { 'application/json': { schema: followSuggestionsDataSchema } },
    },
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
  const region = regionFromQuery(c.req.valid('query'))
  const near = region ? { lat: region.lat, lng: region.lng } : null
  try {
    const candidates = await cache({
      type: 'followCandidates',
      params: [near],
      keep: (found) => found.length > 0,
      fetch: () => loadFollowCandidateRows(near, FOLLOW_CANDIDATE_CAP),
    })
    // No follow list to skip and no viewer DID to scatter by — which is
    // exactly the ranking a signed-out viewer already gets. The wider pool is
    // the consequence: a client that subtracts its own follows from these rows
    // needs more of them than one the server had already filtered.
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
