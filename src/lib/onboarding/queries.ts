import { queryOptions } from '@tanstack/react-query'
import { fetchFollowSuggestions, fetchOnboarding } from './functions'
import type { SavedRegion } from './first-run'
import type { OnboardingPayload } from './functions'
import type { FollowSuggestionsPayload } from './suggestions'

// The onboarding payload as a cached query (VEN-1032) — the entry behind
// both the discovery rail on For You and the /welcome screen.
//
// One entry for the two, rather than the rail getting its own: this read
// resolves the starter packs against a 1000-event slice of the index and
// fans out to the appview for every pack venue's label, and the two
// surfaces are a hover apart (the feed's onboarding nudge links to
// /welcome, and the router preloads on intent). Two independent paths to it
// meant a desktop visit to `/` plus one hover paid for all of that twice.
//
// The rail reaches it through useQuery after mount rather than through the
// landing page's loader — it is `hidden xl:flex`, so below 1280px it must
// cost nothing at all; /welcome reaches it through its loader, where the
// payload is the page.
//
// Keyed by viewer, like forYouQuery and activityQuery and for the same
// reason: most of this payload is public (the resolved packs, the index's
// top tags) but `followedDids`, `prefs` and `signedIn` are not, and nothing
// in this app clears the query cache — signing out is a client-side
// `router.invalidate()`. A single shared entry would hand the next viewer
// the previous one's follow graph, and go on filtering the suggestions by
// it for the whole staleTime below. The cost is a cold entry per account in
// a browser, which is one.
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
//
// Exported because the rail asks the same question for a different reason
// (VEN-1076): an answer this refuses is *present* in the entry, so a rail
// gating its placeholder on `data === undefined` would paint an empty panel
// for the length of the re-read and then fill it from nowhere — the pop-in
// the placeholder is there to remove. One predicate, so the two cannot
// disagree about which answers those are.
export function discoveryWorthKeeping(
  data: OnboardingPayload | undefined,
  viewerDid: string | null,
): boolean {
  if (data === undefined || data.degraded) return false
  return data.signedIn === (viewerDid !== null)
}

export function discoveryQuery(viewerDid: string | null) {
  return queryOptions({
    queryKey: [...DISCOVERY_QUERY_PREFIX, viewerDid ?? ''] as const,
    queryFn: () => fetchOnboarding(),
    staleTime: (query) =>
      discoveryWorthKeeping(query.state.data, viewerDid)
        ? DISCOVERY_STALE_TIME
        : 0,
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
// coordinates (parseRegion applies coordParam).
export function followSuggestionsQuery(
  viewerDid: string | null,
  region: SavedRegion | null,
) {
  return queryOptions({
    queryKey: [
      ...FOLLOW_SUGGESTIONS_QUERY_PREFIX,
      viewerDid ?? '',
      region?.lat ?? null,
      region?.lng ?? null,
    ] as const,
    queryFn: () => fetchFollowSuggestions({ data: { region } }),
    staleTime: (query) =>
      followSuggestionsWorthKeeping(query.state.data, viewerDid)
        ? DISCOVERY_STALE_TIME
        : 0,
    refetchOnWindowFocus: false,
  })
}

// Exported for the same reason discoveryWorthKeeping is. See there.
export function followSuggestionsWorthKeeping(
  data: FollowSuggestionsPayload | undefined,
  viewerDid: string | null,
): boolean {
  if (data === undefined || data.degraded) return false
  return data.signedIn === (viewerDid !== null)
}
