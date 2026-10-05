import { describe, expect, it } from 'vitest'
import { toPostActionInput } from './input'

const BASE = {
  uri: 'at://did:plc:a/app.bsky.feed.post/p1',
  cid: 'cid1',
  action: 'like',
}

describe('toPostActionInput', () => {
  it('accepts a well-formed input', () => {
    expect(toPostActionInput(BASE)).toEqual({ ...BASE, action: 'like' })
  })

  it('passes knownRkey through as string or null, rejecting junk', () => {
    expect(toPostActionInput({ ...BASE, knownRkey: 'rk1' }).knownRkey).toBe(
      'rk1',
    )
    expect(toPostActionInput({ ...BASE, knownRkey: null }).knownRkey).toBeNull()
    expect('knownRkey' in toPostActionInput(BASE)).toBe(false)
    // Real record-key validation, same as the RSVP input: the spec's named
    // exclusions and malformed values must fail loudly here, not surface
    // as a PDS error mid-write.
    expect(() => toPostActionInput({ ...BASE, knownRkey: '' })).toThrow()
    expect(() => toPostActionInput({ ...BASE, knownRkey: '.' })).toThrow()
    expect(() => toPostActionInput({ ...BASE, knownRkey: 'a/b' })).toThrow()
    expect(() => toPostActionInput({ ...BASE, knownRkey: 7 })).toThrow()
  })

  it('rejects bad uris, missing cids and unknown actions', () => {
    expect(() => toPostActionInput({ ...BASE, uri: 'https://x' })).toThrow()
    expect(() => toPostActionInput({ ...BASE, cid: ' ' })).toThrow()
    expect(() => toPostActionInput({ ...BASE, action: 'quote' })).toThrow()
  })

  it('rejects subjects that are not posts', () => {
    // A like whose subject is an event record (or any non-post) would be
    // a permanent, uncounted record in the viewer's repo.
    expect(() =>
      toPostActionInput({
        ...BASE,
        uri: 'at://did:plc:a/community.lexicon.calendar.event/rk1',
      }),
    ).toThrow()
    expect(() =>
      toPostActionInput({ ...BASE, uri: 'at://did:plc:a/only-two' }),
    ).toThrow()
  })
})
