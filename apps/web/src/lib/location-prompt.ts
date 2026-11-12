// Whether to greet a viewer with the location explainer (VEN-1063).
//
// The browser's permission prompt is a sentence we do not write and cannot
// add to, so the explainer goes in front of it: what the location is for, and
// that it never leaves the browser. That only works if it is rare — a modal
// on every visit is a modal that gets dismissed unread — so this is the one
// gate, and it answers "has this viewer already told us where to search, one
// way or another?".
//
// Deliberately pure and deliberately not the near-me path: picking Near Me
// re-opens the same dialog every time, because a viewer who denied the
// browser permission has no other way back to the prompt (the browser will
// not re-ask on its own) and the explainer is where we say so.

import type { LocationSelection } from '#/lib/events/location-selection'

export function shouldPromptForLocation({
  selection,
  seen,
  asksHere,
}: {
  // The persisted pick, or null for "never chose" — the distinction the
  // location cookie exists to keep (an explicit Anywhere is an answer). Since
  // VEN-1085 it is the whole of what the viewer has told us: a URL cannot
  // carry a location, so there is no second place to check.
  selection: LocationSelection | null
  // Whether this device has been shown the explainer before.
  seen: boolean
  // Whether a location answered here filters the page the viewer is on
  // (see the call site: cityFilterRoute of this route is this route). An
  // unprompted modal whose primary button navigates the viewer off the
  // event they followed a link to read is not an offer, it is an
  // interruption — and dismissing it would spend the one ask on a page
  // where the question means nothing.
  asksHere: boolean
}): boolean {
  return asksHere && !seen && selection === null
}
