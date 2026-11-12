import type {
  ViewerCuration,
  ViewerEventState,
  ViewerRsvpSelection,
} from './types'

// The scan ran and the viewer has no RSVP for this event. `rkey: null` says
// that outright, so a submit on top of it writes directly.
export const NO_RSVP: ViewerRsvpSelection = {
  status: null,
  rkey: null,
  degraded: false,
}

// The read failed. `rkey` is absent rather than null — see
// ViewerRsvpSelection: absent is "unknown", so a submit on top of it
// rescans the viewer's repo instead of minting a duplicate RSVP.
export const UNRESOLVED_RSVP: ViewerRsvpSelection = {
  status: null,
  degraded: true,
}

// Nothing saved, nothing followed — and that is the answer, not a fallback.
export const NO_CURATION: ViewerCuration = {
  saved: false,
  following: false,
  degraded: false,
}

// The read failed. Same flags, but the controls must not act on them.
export const UNRESOLVED_CURATION: ViewerCuration = {
  ...NO_CURATION,
  degraded: true,
}

export const SIGNED_OUT_VIEWER_STATE: ViewerEventState = {
  signedIn: false,
  rsvp: NO_RSVP,
  curation: NO_CURATION,
}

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
