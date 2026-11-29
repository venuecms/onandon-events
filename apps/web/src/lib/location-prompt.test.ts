import { describe, expect, it } from 'vitest'
import { shouldPromptForLocation } from './location-prompt'
import type { LocationSelection } from '#/lib/events/location-selection'

const LOCATED = { lat: 59.33, lng: 18.06 }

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

  const chosen: LocationSelection[] = [
    { kind: 'anywhere' },
    { kind: 'near-me', ...LOCATED },
    { kind: 'city', ...LOCATED, city: 'Stockholm' },
  ]
  it.each(chosen)('leaves a viewer who chose %o alone', (selection) => {
    expect(shouldPromptForLocation({ ...NEW_ARRIVAL, selection })).toBe(false)
  })

  it('does not ask where the answer would navigate the viewer away', () => {
    expect(shouldPromptForLocation({ ...NEW_ARRIVAL, asksHere: false })).toBe(
      false,
    )
  })
})
