import { queryOptions } from '@tanstack/react-query'
import { fetchAccountActivity, fetchActivity } from './api'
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

// Which answers are worth holding for the window above. Two are not, and
// caching is what makes them stick:
//
//  - A degraded payload: the Bluesky follow walk failed and nothing retries it.
//  - A payload that disagrees with the header about who is looking. Session
//    restore degrades to null on any transient failure, turning this read into
//    the unscoped network-wide feed — honest for a signed-out viewer, but
//    strangers' activity under a signed-in key, and the root loader never
//    changes the key to get out of it.
//
// Zero rather than a shorter window, so the loader's next fetchQuery goes to
// the server. The cost is that a hover's fetch is re-paid by the click, which
// is right for a payload the page has already called wrong.
//
// Signed-in-ness is all there is to compare: unlike ForYouPayload this carries
// no viewer DID, so an account switched in another tab is caught only by
// forYouQuery's version of this check.
function worthKeeping(
  data: ActivityPayload | undefined,
  viewerDid: string | null,
): boolean {
  if (data === undefined || data.degraded) return false
  return data.signedIn === (viewerDid !== null)
}

export function activityQuery(viewerDid: string | null) {
  return queryOptions({
    queryKey: [...ACTIVITY_QUERY_PREFIX, viewerDid ?? ''] as const,
    queryFn: ({ signal }) => fetchActivity({ signal }),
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

// The event page's account-scoped column (VEN-1037). The payload is the
// same for every viewer — fetchAccountActivity scopes by publisher, not by
// the viewer's graph — but the entry is still keyed by viewer, because the
// payload carries signed-in-ness, and an entry that outlived a logout would
// tell the next person they are still the previous one. worthKeeping
// applies unchanged: a degraded payload and one that
// disagrees about who is looking are both answers the page has already
// called wrong.
export function accountActivityQuery(did: string, viewerDid: string | null) {
  return queryOptions({
    queryKey: [
      ...ACTIVITY_QUERY_PREFIX,
      'account',
      did,
      viewerDid ?? '',
    ] as const,
    queryFn: ({ signal }) => fetchAccountActivity({ did }, { signal }),
    staleTime: (query) =>
      worthKeeping(query.state.data, viewerDid) ? ACTIVITY_STALE_TIME : 0,
    // Same reasoning as activityQuery's: a refocus is not a new visit.
    refetchOnWindowFocus: false,
  })
}
