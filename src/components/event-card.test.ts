import { describe, expect, it } from 'vitest'
import { formatEventDate, locationLabel } from './event-card'

describe('formatEventDate', () => {
  it('returns null for missing or invalid dates', () => {
    expect(formatEventDate(undefined)).toBeNull()
    expect(formatEventDate('not-a-date')).toBeNull()
  })

  it('formats a valid ISO date', () => {
    const out = formatEventDate('2026-10-03T20:00:00.000Z')
    expect(out).toBeTruthy()
    expect(out).toContain('Oct')
  })
})

describe('locationLabel', () => {
  it('returns null when no location has displayable parts', () => {
    expect(locationLabel([])).toBeNull()
    expect(locationLabel([{ latitude: '52.5', longitude: '13.4' }])).toBeNull()
  })

  it('joins name, locality and country of the first labelled location', () => {
    expect(
      locationLabel([
        { latitude: '1', longitude: '2' },
        { name: 'Berghain', locality: 'Berlin', country: 'DE' },
      ]),
    ).toBe('Berghain, Berlin, DE')
  })
})
