// Rare on purpose: a modal on every visit gets dismissed unread. Picking Near
// Me reopens the explainer separately, since a denied permission has no other way back.

import type { LocationSelection } from '#/lib/events/location-selection'

export function shouldPromptForLocation({
  selection,
  seen,
  asksHere,
}: {
  // null is "never chose"; an explicit Anywhere is an answer.
  selection: LocationSelection | null
  seen: boolean
  // False where the answer would navigate the viewer off the page they came to read.
  asksHere: boolean
}): boolean {
  return asksHere && !seen && selection === null
}
