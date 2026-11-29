import type { ViewerEventState, ViewerRsvpSelection } from './types'

export * from '@onandon/events-core/viewer/state'

export function viewerEventStateDegraded(
  state: ViewerEventState | undefined,
): boolean {
  return state !== undefined && (state.rsvp.degraded || state.curation.degraded)
}

// A degraded half carries no information and must not displace an answer the
// viewer already has. The halves fail independently, so each merges alone.
export function mergeViewerEventState(
  prev: ViewerEventState | undefined,
  next: ViewerEventState,
): ViewerEventState {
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

// Each patch keeps the rest of the state intact. With no prior state the patch
// is dropped: fabricating one would assert flags this write never confirmed.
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
