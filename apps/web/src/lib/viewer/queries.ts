import { queryOptions } from '@tanstack/react-query'
import { fetchViewerEventState } from './api'
import { mergeViewerEventState, viewerEventStateDegraded } from './state'
import type { QueryClient } from '@tanstack/react-query'
import type { ViewerEventState } from './types'

// The viewer's DID is in the key so an entry can't outlive a login/logout.
// staleTime 0 because an RSVP made elsewhere must reconverge; no focus refetch
// (the read is expensive) except for an entry with nothing usable in it.
export function viewerEventStateQuery(
  viewerDid: string | null,
  ref: { did: string; rkey: string },
) {
  return queryOptions({
    queryKey: [
      'viewer-event-state',
      viewerDid ?? '',
      ref.did,
      ref.rkey,
    ] as const,
    // Merged so a flaky read can't displace an answer the viewer already has.
    queryFn: async ({ client, queryKey, signal }): Promise<ViewerEventState> =>
      mergeViewerEventState(
        client.getQueryData<ViewerEventState>(queryKey),
        await fetchViewerEventState(ref, { signal }),
      ),
    enabled: viewerDid !== null,
    staleTime: 0,
    refetchOnWindowFocus: ({ state }) =>
      state.data === undefined || viewerEventStateDegraded(state.data),
  })
}

// Cancel first: a refetch started before the write would clobber it, losing the
// RSVP's `rkey` and making the next click mint a duplicate record.
export function patchViewerEventState(
  queryClient: QueryClient,
  queryKey: ReturnType<typeof viewerEventStateQuery>['queryKey'],
  update: (prev: ViewerEventState | undefined) => ViewerEventState | undefined,
): void {
  void queryClient.cancelQueries({ queryKey })
  queryClient.setQueryData<ViewerEventState>(queryKey, update)
}
