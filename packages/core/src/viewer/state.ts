import type {
  ViewerCuration,
  ViewerEventState,
  ViewerRsvpSelection,
} from '@onandon/events-contracts'

export const NO_RSVP: ViewerRsvpSelection = {
  status: null,
  rkey: null,
  degraded: false,
}

// `rkey` absent (not null) means unknown, so a submit rescans rather than minting a duplicate RSVP.
export const UNRESOLVED_RSVP: ViewerRsvpSelection = {
  status: null,
  degraded: true,
}

export const NO_CURATION: ViewerCuration = {
  saved: false,
  following: false,
  degraded: false,
}

export const UNRESOLVED_CURATION: ViewerCuration = {
  ...NO_CURATION,
  degraded: true,
}

export const SIGNED_OUT_VIEWER_STATE: ViewerEventState = {
  signedIn: false,
  rsvp: NO_RSVP,
  curation: NO_CURATION,
}
