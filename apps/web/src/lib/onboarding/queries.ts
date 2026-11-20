import { queryOptions } from '@tanstack/react-query'
import { fetchFollowSuggestions, fetchOnboarding } from './api'
import type { OnboardingPayload } from './api'
import type { SavedRegion } from './first-run'
import type { FollowSuggestionsData } from './suggestions'

// The entry behind both the discovery rail on For You and /welcome.
//
// One entry for the two: this read resolves the starter packs against a
// 1000-event index slice and fans out to the appview for every pack venue's
// label, and the two surfaces are a hover apart, so independent paths meant
// paying for all of that twice.
//
// The rail reaches it through useQuery after mount rather than the landing
// loader, since it is `hidden xl:flex` and must cost nothing below 1280px.
//
// Keyed by viewer because `followedDids`, `prefs` and `signedIn` are not
// public and nothing here clears the query cache — signing out is a
// client-side `router.invalidate()`, so a shared entry would hand the next
// viewer the previous one's follow graph for the whole staleTime.
// Exported for the write that has to reach whichever viewer's entry is
// cached — see patchFollowedVenues.
export const DISCOVERY_QUERY_PREFIX = ['discovery'] as const

// Much longer than the feeds' 30s. This read resolves the starter packs
// against a 1000-event slice of the index and fans out to the appview for
// labels — and what it answers with churns on ingestion timescales, not on
// navigation ones. A rail that re-read on every return to the landing page
// would be the most expensive habit on it.
const DISCOVERY_STALE_TIME = 5 * 60_000

// Which answers are worth holding for the window above — the same two
// refusals forYouQuery and activityQuery document.
//
//  - A degraded payload is one whose store read failed: the packs are empty
//    and so are the tags, so the rail renders nothing. Nothing retries it
//    inside the window, so a zero window is what makes the next mount try.
//  - A payload that disagrees with the key about who is looking. Session
//    restore degrades to null on any transient failure, and an account
//    switched in another tab leaves the root match's session behind
//    entirely — either way the read answers for somebody else, and cached
//    under this key it would keep answering for them, since nothing changes
//    the key to get out of it.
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
    // A refocus is not a new visit, and this read resolves the packs against
    // a 1000-event slice of the index.
    refetchOnWindowFocus: false,
  })
}

// Exported for the follow writes that have to reach it. See patchFollowedVenues.
export const FOLLOW_SUGGESTIONS_QUERY_PREFIX = ['follow-suggestions'] as const

// The rail's Follow Suggestions. Its own entry rather than a field on the
// onboarding payload, so a device's region can be part of the key without
// /welcome paying for a copy per region. Keyed by the region's rounded
// coordinates (parseRegion applies coordParam) and by nothing else: the ranked
// list is public, so unlike discoveryQuery's entry it is shared across viewers
// and may outlive a logout. Which of its rows the viewer already follows is
// subtracted at render time by the rail, out of the feed payload and this
// payload's sibling entry.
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

// A rail the store could not fill is not worth holding; nothing else about it
// can be wrong for this viewer, since nothing about it is theirs.
function suggestionsWorthKeeping(
  data: FollowSuggestionsData | undefined,
): boolean {
  return data !== undefined && !data.degraded
}
