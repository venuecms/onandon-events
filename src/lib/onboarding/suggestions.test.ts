import { describe, expect, it } from 'vitest'
import { followSuggestions, suggestionLabel } from './suggestions'
import type { ResolvedStarterPack } from './packs'

function pack(slug: string, dids: string[]): ResolvedStarterPack {
  return {
    slug,
    title: slug,
    description: slug,
    venues: dids.map((did, i) => ({
      did,
      label: did.toUpperCase(),
      // Descending, the way resolvePacks ranks them.
      eventCount: dids.length - i,
      claimed: false,
    })),
  }
}

describe('followSuggestions', () => {
  it('interleaves the packs instead of draining the first', () => {
    // The packs are ordered most-active first, so concatenating them fills
    // every row from one theme — which is the thing this is for.
    const suggestions = followSuggestions(
      [pack('active', ['a1', 'a2', 'a3']), pack('music', ['m1', 'm2', 'm3'])],
      [],
      4,
    )
    expect(suggestions.map((s) => s.did)).toEqual(['a1', 'm1', 'a2', 'm2'])
  })

  it('drops venues the viewer already follows', () => {
    const suggestions = followSuggestions(
      [pack('active', ['a1', 'a2']), pack('music', ['m1'])],
      ['a1'],
    )
    expect(suggestions.map((s) => s.did)).toEqual(['m1', 'a2'])
  })

  it('shows a venue once however many packs it is in', () => {
    // The packs overlap by construction: the busiest publishers also
    // dominate the themed ones.
    const suggestions = followSuggestions(
      [pack('active', ['shared']), pack('music', ['shared', 'm2'])],
      [],
    )
    expect(suggestions.map((s) => s.did)).toEqual(['shared', 'm2'])
  })

  it('stops at the limit, and copes with ragged and empty packs', () => {
    expect(
      followSuggestions([pack('a', ['x', 'y', 'z'])], [], 2).map((s) => s.did),
    ).toEqual(['x', 'y'])
    expect(
      followSuggestions(
        [pack('empty', []), pack('one', ['o1']), pack('two', ['t1', 't2'])],
        [],
      ).map((s) => s.did),
    ).toEqual(['o1', 't1', 't2'])
    expect(followSuggestions([], [])).toEqual([])
    // Math.max() of an empty spread is -Infinity; the loop must not be
    // handed that as its bound.
    expect(followSuggestions([pack('empty', [])], [])).toEqual([])
  })

  it('carries the label and count through', () => {
    const [first] = followSuggestions([pack('a', ['x'])], [])
    expect(first).toEqual({
      did: 'x',
      label: 'X',
      eventCount: 1,
      claimed: false,
    })
  })
})

describe('suggestionLabel', () => {
  it('uses the resolved name when there is one', () => {
    expect(
      suggestionLabel({
        did: 'did:plc:abc',
        label: 'Fylkingen',
        eventCount: 1,
        claimed: true,
      }),
    ).toBe('Fylkingen')
  })

  it('falls back to the tail of the DID, not the whole thing', () => {
    // The `did:plc:` prefix is what every row shares, so it is the tail that
    // tells two unnamed publishers apart.
    expect(
      suggestionLabel({
        did: 'did:plc:abcdefghijklmnopqrstuvwx',
        label: null,
        eventCount: 1,
        claimed: false,
      }),
    ).toBe('…stuvwx')
  })
})
