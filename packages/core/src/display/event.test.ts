import { describe, expect, it } from 'vitest'
import { eventStatusSlug } from './event.ts'

describe('eventStatusSlug', () => {
  it('has nothing to say about an event with no status', () => {
    expect(eventStatusSlug(undefined)).toBeNull()
    expect(eventStatusSlug('')).toBeNull()
  })

  it('says nothing about an event that is simply going ahead', () => {
    expect(
      eventStatusSlug('community.lexicon.calendar.event#scheduled'),
    ).toBeNull()
  })

  it('unwraps the lexicon fragment', () => {
    expect(eventStatusSlug('community.lexicon.calendar.event#cancelled')).toBe(
      'cancelled',
    )
    expect(eventStatusSlug('community.lexicon.calendar.event#postponed')).toBe(
      'postponed',
    )
  })

  it('returns a status this build has never heard of as it came', () => {
    expect(eventStatusSlug('events.atoll.calendar.event#soldout')).toBe(
      'soldout',
    )
  })

  it('reads a bare token with no fragment as the status itself', () => {
    expect(eventStatusSlug('cancelled')).toBe('cancelled')
    expect(eventStatusSlug('scheduled')).toBeNull()
  })

  it('is null for a value that is nothing but a fragment marker', () => {
    expect(eventStatusSlug('#')).toBeNull()
  })
})
