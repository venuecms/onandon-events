import { queryOptions } from '@tanstack/react-query'
import { fetchViewerEventState } from './api'
import { mergeViewerEventState, viewerEventStateDegraded } from './state'
import type { QueryClient } from '@tanstack/react-query'
import type { ViewerEventState } from './types'

// The viewer half of an event page, fetched by the controls after mount
// rather than awaited in the loader, which blocked every click on an event
// card on a round trip to the viewer's own PDS.
//
// The viewer's DID is part of the key, so unlike eventDetailQuery an entry
// cannot outlive a login/logout and hand one viewer another's RSVPs.
//
// Signed out there is nothing to ask: `enabled: false` keeps the request off
// the page, and the controls render their sign-in hint from the session the
// root loader resolved. That is also hydration-stable, since useQuery never
// fetches during SSR.
//
// staleTime 0, unlike the public event query, because this is the viewer's own
// mutable state and an RSVP made in another client has to reconverge. The
// cached value still renders while the refetch runs.
//
// Window focus is excluded: a refocus is not a new visit, and this read is
// expensive on the far side (a session restore that can refresh OAuth tokens
// under a lock, then an RSVP scan and two bookmark/follow walks). The
// exception is an entry with nothing usable in it — nothing else retries
// those, and the controls are inert until something does.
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
    // Merged against what the entry already held, so a flaky read can't
    // displace an answer the viewer already has — see mergeViewerEventState.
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

// Fold a confirmed write into the shared entry. Cancel first: a refetch that
// started before the write would resolve with the pre-write state and clobber
// it — and losing the RSVP's `rkey` that way would make the next click mint a
// duplicate record (VEN-845). The abort is registered synchronously, so the
// cancelled fetch never writes, and anything that already landed is exactly
// what `update` patches.
export function patchViewerEventState(
  queryClient: QueryClient,
  queryKey: ReturnType<typeof viewerEventStateQuery>['queryKey'],
  update: (prev: ViewerEventState | undefined) => ViewerEventState | undefined,
): void {
  void queryClient.cancelQueries({ queryKey })
  queryClient.setQueryData<ViewerEventState>(queryKey, update)
}
