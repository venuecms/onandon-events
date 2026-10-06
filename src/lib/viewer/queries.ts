import { queryOptions } from '@tanstack/react-query'
import { fetchViewerEventState } from './functions'
import { mergeViewerEventState, viewerEventStateDegraded } from './state'
import type { QueryClient } from '@tanstack/react-query'
import type { ViewerEventState } from './types'

// The viewer half of an event page, fetched by the controls after mount
// instead of awaited in the route loader (VEN-861). The loader used to block
// every click on an event card on a round trip to the viewer's own PDS —
// a third party with nothing to do with the page's content.
//
// Unlike eventDetailQuery this entry is never shared between viewers: the
// viewer's DID is part of the key, so a cache entry cannot outlive a
// login/logout and hand one viewer another's RSVP or bookmarks.
//
// Signed out there is nothing to ask — `enabled: false` keeps the request
// off the page entirely, and the controls render their sign-in hint from the
// session the root loader already resolved. That also keeps SSR
// hydration-stable: server and client both render the same pending (or
// disabled) state, because useQuery never fetches during SSR.
//
// staleTime is 0, not the 60s the public event query gets, because this is
// the viewer's own mutable state: returning to an event they RSVP'd to in
// another client has to reconverge. The cached value still renders
// immediately while that refetch runs, so it costs no interactivity. That
// is one read per visit to an event page — the same cadence the loader used
// to pay.
//
// Window focus is excluded from that, though: a refocus is not a new visit,
// and this read is expensive on the far side (a session restore that can
// refresh OAuth tokens under a distributed lock, then a scan of the viewer's
// RSVP collection and two bookmark/follow walks). The exception is an entry
// with nothing usable in it — a degraded half, or a read that failed outright
// and left no data at all. Nothing else retries those, and the controls are
// inert until something does, so coming back to the tab is the recovery.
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
    queryFn: async ({ client, queryKey }): Promise<ViewerEventState> =>
      mergeViewerEventState(
        client.getQueryData<ViewerEventState>(queryKey),
        await fetchViewerEventState({ data: ref }),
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
