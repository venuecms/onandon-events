import { describe, expect, it } from 'vitest'
import {
  MAX_PREFIX,
  eventPrefixes,
  matchesQuery,
  prefixesOf,
  queryTokens,
  tokenize,
} from './text'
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

describe('prefixesOf', () => {
  it('yields every prefix up to the cap', () => {
    expect(prefixesOf('abc')).toEqual(['a', 'ab', 'abc'])
    expect(prefixesOf('x'.repeat(MAX_PREFIX + 5))).toHaveLength(MAX_PREFIX)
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

  it('matches everything on an empty query', () => {
    expect(matchesQuery(event, '   ')).toBe(true)
  })

  it('handles query tokens longer than the index cap', () => {
    const long = makeEvent({ name: 'Gesamtkunstwerk Abend' })
    expect(matchesQuery(long, 'gesamtkunstwerk')).toBe(true)
    expect(matchesQuery(long, 'gesamtkunstwerx')).toBe(false)
  })
})

describe('eventPrefixes', () => {
  it('covers prefixes of every searchable field', () => {
    const e = makeEvent({
      name: 'Berlin',
      tags: ['drone'],
      artists: [{ name: 'Kali', order: 0 }],
    })
    const p = eventPrefixes(e)
    expect(p.has('b')).toBe(true)
    expect(p.has('berlin')).toBe(true)
    expect(p.has('dron')).toBe(true)
    expect(p.has('kali')).toBe(true)
    expect(p.has('erlin')).toBe(false)
  })

  // VEN-971: the prefix fan-out is the store's dominant memory cost, and
  // descriptions are ~95% of it (measured: 801 entries/event with, 46
  // without). Keeping them out is what makes the index fit.
  it('leaves description prose out of the index', () => {
    const e = makeEvent({
      name: 'Berlin',
      description: 'A long evening of improvised zithers',
    })
    const p = eventPrefixes(e)
    expect(p.has('berlin')).toBe(true)
    expect(p.has('zithers')).toBe(false)
    expect(p.has('improvised')).toBe(false)
  })

  // The predicate and the index share one haystack on purpose. A predicate
  // that matched more than the index could offer would make the candidate set
  // a *subset* of the matches, which no downstream filtering can repair — the
  // index would hand back fewer events than the search claims to cover.
  it('does not match description-only queries, matching the index', () => {
    const e = makeEvent({
      name: 'Berlin',
      description: 'A long evening of improvised zithers',
    })
    expect(matchesQuery(e, 'zithers')).toBe(false)
    expect(matchesQuery(e, 'berl')).toBe(true)
  })

  it('indexes the fields a user actually types, description aside', () => {
    const e = makeEvent({
      name: 'Night Shift',
      description: 'ignored prose',
      locations: [{ name: 'Inkonst', locality: 'Malmö' }],
      uris: [{ uri: 'https://tickets.example', name: 'Tickets' }],
      tags: ['drone'],
      artists: [{ name: 'Kali Malone', order: 0 }],
    })
    const p = eventPrefixes(e)
    for (const token of [
      'night',
      'shift',
      'inkonst',
      'malmo',
      'tickets',
      'drone',
      'malone',
    ]) {
      expect(p.has(token)).toBe(true)
    }
    expect(p.has('prose')).toBe(false)
  })
})
