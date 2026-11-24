// The answers an event page's viewer half can carry, in packages/core because
// the API builds them too, re-exported from here for the browser code that
// reads them. What stays is the client's own cache merging and patching, which
// no response carries.

import type { ViewerEventState, ViewerRsvpSelection } from './types'

export * from '@onandon/events-core/viewer/state'

export function viewerEventStateDegraded(
  state: ViewerEventState | undefined,
): boolean {
  return state !== undefined && (state.rsvp.degraded || state.curation.degraded)
}

// Fold a fresh read into what the entry already held, half by half. A
// degraded half carries no information, so it must not displace an answer
// the viewer already got: otherwise a single flaky refetch re-labels their
// saved event "Save" and un-presses their confirmed RSVP. Both halves fail
// independently, so each is merged on its own.
export function mergeViewerEventState(
  prev: ViewerEventState | undefined,
  next: ViewerEventState,
): ViewerEventState {
  // Signing out (or a grant dying) invalidates everything that was read as
  // that viewer, degraded or not.
  if (prev === undefined || prev.signedIn !== next.signedIn) return next
  return {
    signedIn: next.signedIn,
    rsvp: next.rsvp.degraded && !prev.rsvp.degraded ? prev.rsvp : next.rsvp,
    curation:
      next.curation.degraded && !prev.curation.degraded
        ? prev.curation
        : next.curation,
  }
}

// Cache patches for the three writes an event page can make. Each keeps the
// rest of the state intact, so confirming an RSVP cannot quietly reset the
// viewer's saved/following flags (or vice versa) — the controls read all of
// them out of one query entry.
//
// `prev === undefined` means the fetch has not landed, which the controls
// forbid by staying disabled until it has. There is no prior state to patch
// and fabricating one would assert flags this write never confirmed, so the
// patch is dropped.
export function withRsvp(
  prev: ViewerEventState | undefined,
  rsvp: ViewerRsvpSelection,
): ViewerEventState | undefined {
  return prev ? { ...prev, rsvp } : undefined
}

export function withSaved(
  prev: ViewerEventState | undefined,
  saved: boolean,
): ViewerEventState | undefined {
  return prev ? { ...prev, curation: { ...prev.curation, saved } } : undefined
}

export function withFollowing(
  prev: ViewerEventState | undefined,
  following: boolean,
): ViewerEventState | undefined {
  return prev
    ? { ...prev, curation: { ...prev.curation, following } }
    : undefined
}
