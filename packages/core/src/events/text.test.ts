import { describe, expect, it } from 'vitest'
import { eventTokens, queryTokens, tokenize } from './text.ts'
import type { VenueEvent } from './types.ts'

function makeEvent(overrides: Partial<VenueEvent>): VenueEvent {
  return {
    uri: 'at://did:plc:test/community.lexicon.calendar.event/rk',
    did: 'did:plc:test',
    rkey: 'rk',
    name: 'Event',
    createdAt: '2026-08-01T00:00:00.000Z',
    locations: [],
    uris: [],
    tags: [],
    source: 'atproto',
    ...overrides,
  }
}

describe('tokenize', () => {
  it('lowercases and splits on punctuation and whitespace', () => {
    expect(tokenize('Berlin Noise-Night!')).toEqual([
      'berlin',
      'noise',
      'night',
    ])
  })

  it('folds diacritics', () => {
    expect(tokenize('Malmö Köln')).toEqual(['malmo', 'koln'])
  })

  it('returns nothing for blank input', () => {
    expect(tokenize('  —  ')).toEqual([])
  })
})

describe('queryTokens', () => {
  it('dedupes repeated tokens', () => {
    expect(queryTokens('drone Drone')).toEqual(['drone'])
  })
})

describe('eventTokens', () => {
  it('includes the venue name the sidecar overlays', () => {
    const overlaid = makeEvent({ name: 'Hearing Voices', venueName: 'FRIM' })
    expect(eventTokens(overlaid).has('frim')).toBe(true)
  })
})

describe('eventTokens', () => {
  it('covers every searchable field a user actually types', () => {
    const e = makeEvent({
      name: 'Night Shift',
      description: 'improvised prose',
      locations: [{ name: 'Inkonst', locality: 'Malmö' }],
      uris: [{ uri: 'https://tickets.example', name: 'Tickets' }],
      tags: ['drone'],
      artists: [{ name: 'Kali Malone', order: 0 }],
    })
    const tokens = eventTokens(e)
    for (const token of [
      'night',
      'shift',
      'improvised',
      'prose',
      'inkonst',
      'malmo',
      'tickets',
      'drone',
      'malone',
    ]) {
      expect(tokens.has(token)).toBe(true)
    }
    // Whole tokens, not prefixes: the search query does the prefix matching, and
    // the SQL haystack is fed this same set (see eventSearchText).
    expect(tokens.has('nigh')).toBe(false)
  })
})
