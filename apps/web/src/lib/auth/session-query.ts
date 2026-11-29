// The session only changes through login (a full document load) and logout
// (which resets this entry), so it is cached for the whole session.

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

// Every session-ending path must call this before router.invalidate(): the
// entry never goes stale, so invalidation alone keeps the signed-in user.
export function resetSessionQuery(queryClient: QueryClient): void {
  queryClient.removeQueries({ queryKey: SESSION_QUERY_KEY })
}
