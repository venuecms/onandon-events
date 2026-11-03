import { describe, expect, it } from 'vitest'
import { eventTokens, matchesQuery, queryTokens, tokenize } from './text'
import type { VenueEvent } from './types'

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

describe('matchesQuery', () => {
  const event = makeEvent({
    name: 'Berlin Noise Night',
    locations: [{ locality: 'Berlin', country: 'DE' }],
    artists: [{ name: 'Kali Malone', order: 0 }],
    tags: ['drone'],
  })

  it('matches token prefixes as you type', () => {
    expect(matchesQuery(event, 'b')).toBe(true)
    expect(matchesQuery(event, 'berl')).toBe(true)
    expect(matchesQuery(event, 'kali mal')).toBe(true)
  })

  it('rejects infix fragments and missing tokens', () => {
    expect(matchesQuery(event, 'rlin')).toBe(false)
    expect(matchesQuery(event, 'berlin techno')).toBe(false)
  })

  it('matches the venue name the sidecar overlays', () => {
    // The SQL haystack carries it (extrasSearchText), so this predicate has
    // to as well — a third asymmetry between the two legs is how a re-applied
    // `q` filter would silently drop every venue-name hit (VEN-1027).
    const overlaid = makeEvent({ name: 'Hearing Voices', venueName: 'FRIM' })
    expect(matchesQuery(overlaid, 'frim')).toBe(true)
    expect(matchesQuery(overlaid, 'fri')).toBe(true)
    expect(eventTokens(overlaid).has('frim')).toBe(true)
  })

  it('matches everything on an empty query', () => {
    expect(matchesQuery(event, '   ')).toBe(true)
  })

  it('matches a long token in full, not just its leading prefix', () => {
    const long = makeEvent({ name: 'Gesamtkunstwerk Abend' })
    expect(matchesQuery(long, 'gesamtkunstwerk')).toBe(true)
    expect(matchesQuery(long, 'gesamtkunstwerx')).toBe(false)
  })

  // VEN-980: descriptions were out of this haystack only because the redis
  // prefix index could not afford to fan them out (VEN-971), and a predicate
  // matching more than the index could offer would have made search miss
  // events it claimed to cover. Postgres indexes them for free, so the
  // predicate reads them too — which does NOT make it interchangeable with
  // the SQL haystack (see matchesQuery's note); it just stops the two from
  // disagreeing about the field a user most often searches.
  it('matches description prose, the one haystack both sides read', () => {
    const e = makeEvent({
      name: 'Berlin',
      description: 'A long evening of improvised zithers',
    })
    expect(matchesQuery(e, 'zither')).toBe(true)
    expect(matchesQuery(e, 'improv')).toBe(true)
    expect(matchesQuery(e, 'berl')).toBe(true)
    expect(matchesQuery(e, 'harpsichord')).toBe(false)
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
    // Whole tokens, not prefixes: matchesQuery does the prefix matching, and
    // the SQL haystack is fed this same set (see eventSearchText).
    expect(tokens.has('nigh')).toBe(false)
  })
})
