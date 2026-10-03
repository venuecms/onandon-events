import { describe, expect, it } from 'vitest'
import { toFollowInput, toSaveInput } from './functions'

describe('toSaveInput', () => {
  it('passes through a valid save toggle', () => {
    expect(
      toSaveInput({ did: ' did:plc:abc ', rkey: 'xyz', saved: true }),
    ).toEqual({ did: 'did:plc:abc', rkey: 'xyz', saved: true })
    expect(
      toSaveInput({ did: 'did:plc:abc', rkey: 'xyz', saved: false }),
    ).toEqual({ did: 'did:plc:abc', rkey: 'xyz', saved: false })
  })

  it('rejects missing identifiers and non-boolean saved', () => {
    expect(() => toSaveInput({ did: '', rkey: 'xyz', saved: true })).toThrow()
    expect(() =>
      toSaveInput({ did: 'did:plc:abc', rkey: ' ', saved: true }),
    ).toThrow()
    expect(() =>
      toSaveInput({ did: 'did:plc:abc', rkey: 'xyz', saved: 'yes' }),
    ).toThrow('saved must be boolean')
    expect(() => toSaveInput({ did: 'did:plc:abc', rkey: 'xyz' })).toThrow()
  })

  it('rejects non-object input instead of crashing', () => {
    expect(() => toSaveInput(null)).toThrow('invalid save input')
    expect(() => toSaveInput('save')).toThrow('invalid save input')
  })
})

describe('toFollowInput', () => {
  it('passes through a valid follow toggle', () => {
    expect(toFollowInput({ did: ' did:plc:venue ', following: true })).toEqual({
      did: 'did:plc:venue',
      following: true,
    })
  })

  it('rejects missing did and non-boolean following', () => {
    expect(() => toFollowInput({ did: '', following: true })).toThrow()
    expect(() => toFollowInput({ did: 'did:plc:venue', following: 1 })).toThrow(
      'following must be boolean',
    )
    expect(() => toFollowInput({ did: 'did:plc:venue' })).toThrow()
    expect(() => toFollowInput(undefined)).toThrow('invalid follow input')
  })
})
