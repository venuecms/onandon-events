import { describe, expect, it } from 'vitest'
import {
  MAX_SUGGESTIONS,
  rankFollowCandidates,
  suggestionLabel,
  toFollowCandidates,
  visibleSuggestions,
} from './suggestions'
import type { FollowCandidate, FollowSuggestion } from './suggestions'

function candidate(did: string, km: number | null = null): FollowCandidate {
  return { did, km, city: null }
}

function row(did: string): FollowSuggestion {
  return { did, label: did, avatar: null, city: null }
}

const dids = (list: { did: string }[]) => list.map((item) => item.did)

const MANY = Array.from({ length: 40 }, (_, i) => candidate(`did:plc:v${i}`))

describe('toFollowCandidates', () => {
  const stored = (did: string, record: string) => ({
    did,
    record,
    km: 1,
    city: 'Oslo',
  })

  it('keeps a record the follow gate would accept', () => {
    expect(toFollowCandidates([stored('a', '{"name":"Fylkingen"}')])).toEqual([
      { did: 'a', km: 1, city: 'Oslo' },
    ])
  })

  it('counts a record that fails to parse as no sidecar', () => {
    expect(
      toFollowCandidates([
        stored('empty', '{"createdAt":"2026-01-01"}'),
        stored('broken', '{not json'),
      ]),
    ).toEqual([])
  })
})

describe('rankFollowCandidates', () => {
  it('puts the nearest first', () => {
    const ranked = rankFollowCandidates(
      [candidate('far', 900), candidate('near', 2), candidate('mid', 40)],
      [],
      'viewer',
    )
    expect(dids(ranked)).toEqual(['near', 'mid', 'far'])
  })

  it('ranks unmeasured venues after every measured one', () => {
    const ranked = rankFollowCandidates(
      [candidate('unlocated'), candidate('far', 9000)],
      [],
      'viewer',
    )
    expect(dids(ranked)).toEqual(['far', 'unlocated'])
  })

  it('removes followed accounts before the limit, so they cost no row', () => {
    // The nearest are all followed: the rail still fills from the next ones.
    const ranked = rankFollowCandidates(
      [
        candidate('a', 1),
        candidate('b', 2),
        candidate('c', 3),
        candidate('d', 4),
      ],
      ['a', 'b'],
      'viewer',
      2,
    )
    expect(dids(ranked)).toEqual(['c', 'd'])
  })

  it('gives the same order for the same viewer, whatever the input order', () => {
    const once = rankFollowCandidates(MANY, [], 'did:plc:viewer')
    const again = rankFollowCandidates(
      [...MANY].reverse(),
      [],
      'did:plc:viewer',
    )
    expect(dids(again)).toEqual(dids(once))
  })

  it('varies with no region, instead of everyone getting the same accounts', () => {
    const inputOrder = dids(MANY).slice(0, MAX_SUGGESTIONS)
    const first = dids(rankFollowCandidates(MANY, [], 'did:plc:one', 6))
    const second = dids(rankFollowCandidates(MANY, [], 'did:plc:two', 6))
    expect(first).not.toEqual(inputOrder)
    expect(first).not.toEqual(second)
  })
})

describe('visibleSuggestions', () => {
  const pool = ['a', 'b', 'c', 'd'].map(row)
  const none = new Set<string>()

  it('backfills when a card follows a venue in the rail', () => {
    expect(dids(visibleSuggestions(pool, new Set(['a']), none, 3))).toEqual([
      'b',
      'c',
      'd',
    ])
  })

  it('keeps a row in place after its own pill follows it', () => {
    const kept = new Set(['a'])
    expect(dids(visibleSuggestions(pool, kept, kept, 3))).toEqual([
      'a',
      'b',
      'c',
    ])
  })

  it('stops at the six rows the frames draw', () => {
    const many = Array.from({ length: 24 }, (_, i) => row(`d${i}`))
    expect(visibleSuggestions(many, none, none)).toHaveLength(MAX_SUGGESTIONS)
  })
})

describe('suggestionLabel', () => {
  it('prefers the resolved name', () => {
    expect(suggestionLabel({ ...row('did:plc:x'), label: 'Fylkingen' })).toBe(
      'Fylkingen',
    )
  })

  it('falls back to the tail of the DID, not the whole thing', () => {
    // The `did:plc:` prefix is what every row shares, so it is the tail that
    // tells two unnamed publishers apart.
    expect(
      suggestionLabel({
        ...row('did:plc:abcdefghijklmnopqrstuvwx'),
        label: null,
      }),
    ).toBe('…stuvwx')
  })
})
