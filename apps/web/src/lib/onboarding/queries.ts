import { queryOptions } from '@tanstack/react-query'
import { fetchFollowSuggestions, fetchOnboarding } from './api'
import type { OnboardingPayload } from './api'
import type { SavedRegion } from './first-run'
import type { FollowSuggestionsData } from './suggestions'

// Shared by the rail and /welcome. Keyed by viewer: `followedDids`, `prefs` and
// `signedIn` aren't public, and sign-out doesn't clear the query cache.
export const DISCOVERY_QUERY_PREFIX = ['discovery'] as const

// Much longer than the feeds' 30s: the read is expensive and churns on ingestion timescales.
const DISCOVERY_STALE_TIME = 5 * 60_000

// Not held: a degraded payload (store read failed), or one whose viewer
// disagrees with the key, since nothing would change the key to escape it.
function worthKeeping(
  data: OnboardingPayload | undefined,
  viewerDid: string | null,
): boolean {
  if (data === undefined || data.degraded) return false
  return data.signedIn === (viewerDid !== null)
}

export function discoveryQuery(viewerDid: string | null) {
  return queryOptions({
    queryKey: [...DISCOVERY_QUERY_PREFIX, viewerDid ?? ''] as const,
    queryFn: ({ signal }) => fetchOnboarding({ signal }),
    staleTime: (query) =>
      worthKeeping(query.state.data, viewerDid) ? DISCOVERY_STALE_TIME : 0,
    refetchOnWindowFocus: false,
  })
}

export const FOLLOW_SUGGESTIONS_QUERY_PREFIX = ['follow-suggestions'] as const

// Public and keyed by rounded region only, so shared across viewers; the rail
// subtracts what the viewer follows at render time.
export function followSuggestionsQuery(region: SavedRegion | null) {
  return queryOptions({
    queryKey: [
      ...FOLLOW_SUGGESTIONS_QUERY_PREFIX,
      region?.lat ?? null,
      region?.lng ?? null,
    ] as const,
    queryFn: ({ signal }) => fetchFollowSuggestions(region, { signal }),
    staleTime: (query) =>
      suggestionsWorthKeeping(query.state.data) ? DISCOVERY_STALE_TIME : 0,
    refetchOnWindowFocus: false,
  })
}

function suggestionsWorthKeeping(
  data: FollowSuggestionsData | undefined,
): boolean {
  return data !== undefined && !data.degraded
}
