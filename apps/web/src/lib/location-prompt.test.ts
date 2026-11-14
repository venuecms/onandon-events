import { describe, expect, it } from 'vitest'
import { shouldPromptForLocation } from './location-prompt'
import type { LocationSelection } from '#/lib/events/location-selection'

// Stockholm, at the precision geoFilterPatch writes.
const LOCATED = { lat: 59.33, lng: 18.06 }

// A viewer who has never been asked and has never chosen, on a page a
// location filters: the one state the explainer is for.
const NEW_ARRIVAL = {
  selection: null,
  seen: false,
  asksHere: true,
}

describe('who gets the location explainer (VEN-1063)', () => {
  it('asks a first-time arrival', () => {
    expect(shouldPromptForLocation(NEW_ARRIVAL)).toBe(true)
  })

  it('asks once per device, not once per page view', () => {
    expect(shouldPromptForLocation({ ...NEW_ARRIVAL, seen: true })).toBe(false)
  })

  // Every stored selection is an answer to this question, including the
  // explicit Anywhere a Clear location writes: a viewer who chose to search
  // everywhere must not be asked to share their location on the next visit.
  const chosen: LocationSelection[] = [
    { kind: 'anywhere' },
    { kind: 'near-me', ...LOCATED },
    { kind: 'city', ...LOCATED, city: 'Stockholm' },
  ]
  it.each(chosen)('leaves a viewer who chose %o alone', (selection) => {
    expect(shouldPromptForLocation({ ...NEW_ARRIVAL, selection })).toBe(false)
  })

  // It used to take the search as well, and a link carrying `?lat=` waved it
  // off. A link cannot say where any more (VEN-1085) — the geo params are
  // read off nothing and scrubbed on arrival — so the stored selection is
  // the whole of what this asks about, and the viewer a shared link arrives
  // on is owed the question like any other.

  // A location answered on an event page, /saved or /venues/<did> would
  // navigate the viewer to /events — off the page they followed a link to
  // read. Dismissing it there would also spend the one ask on a page where
  // the question means nothing.
  it('does not ask where the answer would navigate the viewer away', () => {
    expect(shouldPromptForLocation({ ...NEW_ARRIVAL, asksHere: false })).toBe(
      false,
    )
  })
})
