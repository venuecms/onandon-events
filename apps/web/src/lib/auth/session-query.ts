// The session read as a query, for the root route's beforeLoad (VEN-1047
// follow-up). It used to be the root *loader*, which children could only
// reach through parentMatchPromise — session restore serialized in front of
// every viewer-scoped feed read, and `/` could not know the viewer in its
// beforeLoad at all, so the persisted location restored there through a
// post-hydration effect that paid the feed read twice.
//
// Through the query cache rather than a bare await in beforeLoad, because
// beforeLoad re-runs on every navigation and the session only changes through
// login (a full document load — the OAuth callback is a redirect) and logout
// (which resets this entry by hand, see site-header). staleTime Infinity
// makes that one read per document on the server and one per session on the
// client; gcTime Infinity keeps an idle tab from re-paying it after the
// default collection window.
//
// The API answers null for an unreachable session store, so getCurrentUser
// does not reject for that — but the .catch stays as the belt: a *transport*
// failure of the request itself would otherwise reject the root beforeLoad,
// and the whole app is behind it.

import { queryOptions } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { getCurrentUser } from './api'
import type { SessionUser } from '@onandon/events-contracts'

const SESSION_QUERY_KEY = ['session'] as const

export function sessionQuery() {
  return queryOptions({
    queryKey: SESSION_QUERY_KEY,
    queryFn: ({ signal }): Promise<SessionUser | null> =>
      getCurrentUser({ signal }).catch(() => null),
    staleTime: Infinity,
    gcTime: Infinity,
  })
}

// What every session-ending path must call before router.invalidate():
// the entry is never stale, so an invalidation alone would be answered from
// the cached signed-in user and the header would keep the account menu up.
// Beside the key rather than at the call site, so the next sign-out surface
// (a mobile-nav sign out, a session-expired handler) gets the reset by
// reaching for the one exported affordance instead of re-deriving the
// invariant from this file's comments.
export function resetSessionQuery(queryClient: QueryClient): void {
  queryClient.removeQueries({ queryKey: SESSION_QUERY_KEY })
}
