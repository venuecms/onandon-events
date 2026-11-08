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

import { hasGeoCoords } from '#/lib/events/filter'
import type { LocationSelection } from '#/lib/events/location-selection'
import type { EventFilters } from '#/lib/events/types'

export function shouldPromptForLocation({
  selection,
  search,
  seen,
  asksHere,
}: {
  // The persisted pick, or null for "never chose" — the distinction the
  // location cookie exists to keep (an explicit Anywhere is an answer).
  selection: LocationSelection | null
  search: EventFilters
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
  if (!asksHere || seen || selection !== null) return false
  // Through the shared gate rather than reading the pair here: a lone `?lat=`
  // is not a location (it narrows nothing), so that viewer is looking at the
  // unfiltered feed and the ask still holds.
  return !hasGeoCoords(search)
}
