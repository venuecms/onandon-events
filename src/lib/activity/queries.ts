import { queryOptions } from '@tanstack/react-query'
import { fetchActivity, fetchVenueActivity } from './functions'
import type { ActivityPayload } from './types'

// The standalone Activity tab's payload (/activity, the mobile bottom nav).
//
// Through the shared query cache rather than straight out of the route
// loader, for the reason spelled out in eventDetailQuery: with
// `defaultPreload: 'intent'` the router runs the loader on hover and again on
// the click, so a loader that calls the server fn directly pays for this read
// twice and keeps nothing for the next visit. This is the most expensive read
// in the app — a cold-store sweep, the activity log, the viewer's bookmark
// walk, a Bluesky follow walk and two appview fetches — and it sat behind a
// permanent nav tab (VEN-860).
//
// Keyed by viewer, like viewerEventStateQuery: since VEN-869 the feed is
// scoped to the people the viewer follows, so an entry that outlived a logout
// would show the next person the previous one's scoped activity. Signed out
// the feed is network-wide and public, which is a real answer rather than
// nothing to ask — so there is an entry for that too, shared by every
// signed-out visitor to this browser.
export const ACTIVITY_QUERY_PREFIX = ['activity'] as const

// Matches the store's own refresh cadence, same as the event feed's: it
// defers a re-read rather than preventing one, and the cached payload still
// paints immediately while that re-read runs.
const ACTIVITY_STALE_TIME = 30_000

// Which answers are worth holding on to for the window above. The two that
// aren't both used to repair themselves for free, because the loader re-read
// on every navigation; caching is what makes them stick, so they have to be
// named here.
//
//  - A degraded payload: the Bluesky follow walk failed, the feed says
//    "couldn't be loaded", and nothing in the page retries it.
//  - A payload that disagrees with the header about who is looking. Session
//    restore degrades to null on any transient failure, which turns this read
//    into the *unscoped*, network-wide feed with every star empty — and
//    `degraded: false`, because network-wide is the honest answer for a
//    signed-out viewer. Cached under a signed-in viewer's key it would be
//    strangers' activity, and the root loader (staleTime Infinity,
//    shouldReload: false) never changes the key to get out of it.
//
// Zero, not a shorter window: the next read through this entry — the loader's
// fetchQuery, on the next navigation here — goes to the server instead of
// serving what it holds. The cost is that for these two cases a hover's fetch
// is re-paid by the click that follows it, since nothing in a zero window is
// reusable; that is the correct answer for a payload the page has already told
// the viewer is wrong, and it is the only case where the preload doesn't pay.
// (Signed-in-ness is all there is to compare: unlike ForYouPayload this one
// carries no viewer DID, so an account switched in another tab is caught only
// by forYouQuery's version of this check.)
function worthKeeping(
  data: ActivityPayload | undefined,
  viewerDid: string | null,
): boolean {
  if (data === undefined || data.degraded) return false
  return data.signedIn === (viewerDid !== null)
}

// The event page's activity column (VEN-1037): activity on one account's
// events, network-wide — see scopeActivityToAccount. Keyed by the account
// *and* the viewer: the scope is viewer-agnostic, but the payload still
// carries the viewer's saved stars and signed-in copy, and an entry that
// survived a logout would render the previous viewer's stars on the next
// one's page. Same keep/drop rule as activityQuery, for the same reasons.
//
// Under ACTIVITY_QUERY_PREFIX, not a prefix of its own: a save invalidates
// every activity payload by that prefix (invalidateCuratedFeeds — it exists
// because these payloads carry the viewer's stars), and a key outside it
// would hold a pre-toggle star for the rest of its window. The *follow*
// sweep (patchFollowedVenues) carves this key back out by the predicate
// below: a follow cannot change an account-scoped payload, its sweep
// refetches active queries, and the one page that mounts this column is the
// page whose rail the follows are clicked on — so riding it would re-pay
// the whole read per click for nothing. No collision with activityQuery's
// own keys: its second segment is a viewer DID or '', never the literal
// 'venue'.
export function isVenueActivityKey(queryKey: readonly unknown[]): boolean {
  return queryKey[0] === ACTIVITY_QUERY_PREFIX[0] && queryKey[1] === 'venue'
}

export function venueActivityQuery(did: string, viewerDid: string | null) {
  return queryOptions({
    queryKey: [
      ...ACTIVITY_QUERY_PREFIX,
      'venue',
      did,
      viewerDid ?? '',
    ] as const,
    queryFn: () => fetchVenueActivity({ data: { did } }),
    staleTime: (query) =>
      worthKeeping(query.state.data, viewerDid) ? ACTIVITY_STALE_TIME : 0,
    // As on activityQuery: a refocus is not a new visit, and the entries not
    // worth keeping re-read on the next mount instead.
    refetchOnWindowFocus: false,
  })
}

export function activityQuery(viewerDid: string | null) {
  return queryOptions({
    queryKey: [...ACTIVITY_QUERY_PREFIX, viewerDid ?? ''] as const,
    queryFn: () => fetchActivity(),
    staleTime: (query) =>
      worthKeeping(query.state.data, viewerDid) ? ACTIVITY_STALE_TIME : 0,
    // A refocus is not a new visit, and this is the heaviest read in the app —
    // a follow walk and two appview fetches — so a tab left parked on this feed
    // must not re-pay it every time the viewer comes back. Unlike
    // viewerEventStateQuery, not even for the entries above that aren't worth
    // keeping: both of their causes can be permanent rather than transient (a
    // dead OAuth grant answers every read as signed-out; getRelationships 400s
    // for good on a DID the Bluesky appview won't resolve), so a focus retry
    // would re-pay this forever and never agree. Their staleTime of 0 already
    // re-reads on the next mount, which is what the degraded panel's "refresh
    // to try again" asks for, and the page stays readable in the meantime.
    refetchOnWindowFocus: false,
  })
}
