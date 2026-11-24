import type {
  ViewerCuration,
  ViewerEventState,
  ViewerRsvpSelection,
} from '@onandon-events/contracts'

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
