import { queryOptions } from '@tanstack/react-query'
import { fetchAccountActivity, fetchActivity } from './api'
import type { ActivityPayload } from './types'

// Keyed by viewer: the feed is scoped to their follows, and must not outlive a
// logout.
export const ACTIVITY_QUERY_PREFIX = ['activity'] as const

const ACTIVITY_STALE_TIME = 30_000

// Not worth keeping: a degraded payload, or one whose signed-in-ness disagrees
// with the header (session restore degrades to null on a transient failure).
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
    // Not even for unkept entries: their causes can be permanent, so a focus
    // retry would re-pay this forever.
    refetchOnWindowFocus: false,
  })
}

// Keyed by viewer though the payload isn't scoped to one: it carries
// signed-in-ness.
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
    refetchOnWindowFocus: false,
  })
}
