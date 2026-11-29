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

/**
 * The welcome screen's payload: the public catalog with the viewer's own half
 * folded in.
 *
 * Two reads rather than one, joined here. The catalog is identical for every
 * viewer and is held at the CDN; the follows and saved picks beside it are the
 * opposite of cacheable, and a single payload could be neither.
 */
export type OnboardingPayload = OnboardingCatalog & OnboardingViewer

// What a viewer half that could not be read looks like. Signed-out rather than
// a throw, because the page it decorates works without it — and because every
// query over this payload already refuses to keep an answer that disagrees
// with the header about who is looking, so a signed-in viewer re-reads it on
// the next mount instead of being stuck with this.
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

/**
 * The rail's suggestions — public, and the same for every viewer.
 *
 * Who they are filtered for stays here rather than on the wire: the rail
 * subtracts what the viewer already follows (`visibleSuggestions`), which it
 * has to do anyway for follows made since the read.
 */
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
