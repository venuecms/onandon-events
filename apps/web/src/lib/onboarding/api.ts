import { api } from '#/lib/api/client'
import type { RequestOptions } from '@onandon/events-api-client'
import type {
  DiscoveryPrefs,
  DiscoveryPrefsPatch,
  FollowPackInput,
  FollowSuggestionsData,
  OnboardingCatalog,
  OnboardingViewer,
  SavedRegion,
} from '@onandon/events-contracts'

export type { FollowPackInput } from '@onandon/events-contracts'

/** Two reads: the catalog is CDN-cached, the viewer's half is not cacheable at all. */
export type OnboardingPayload = OnboardingCatalog & OnboardingViewer

// Signed-out rather than a throw: the page works without it, and queries re-read
// on mismatch with the header's viewer.
const VIEWER_UNREAD: OnboardingViewer = {
  signedIn: false,
  followedDids: [],
  prefs: null,
}

export async function fetchOnboarding(
  options?: RequestOptions,
): Promise<OnboardingPayload> {
  const client = api()
  const catalog = client.onboarding.catalog(options)
  const viewer = client.onboarding.viewer(options).catch(() => VIEWER_UNREAD)
  return { ...(await catalog), ...(await viewer) }
}

/** Public; the rail subtracts the viewer's follows (`visibleSuggestions`). */
export function fetchFollowSuggestions(
  region: SavedRegion | null,
  options?: RequestOptions,
): Promise<FollowSuggestionsData> {
  return api().onboarding.followSuggestions(region, options)
}

export function submitDiscoveryPrefs(
  patch: DiscoveryPrefsPatch,
): Promise<void> {
  return api().onboarding.prefs(patch)
}

export function submitFollowPack(
  input: FollowPackInput,
): Promise<{ followedDids: Array<string> }> {
  return api().onboarding.followPack(input)
}

export type { DiscoveryPrefs }
