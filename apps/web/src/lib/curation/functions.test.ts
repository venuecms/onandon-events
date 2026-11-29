import { describe, expect, it } from 'vitest'
import {
  earlierInputInputSchema,
  followInputInputSchema,
  saveInputInputSchema,
} from '@onandon/events-contracts'

const toSaveInput = (data: unknown) => saveInputInputSchema.parse(data)
const toFollowInput = (data: unknown) => followInputInputSchema.parse(data)
const toEarlierInput = (data: unknown) => earlierInputInputSchema.parse(data)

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
    ).toThrow()
    expect(() => toSaveInput({ did: 'did:plc:abc', rkey: 'xyz' })).toThrow()
  })

  it('rejects non-object input instead of crashing', () => {
    expect(() => toSaveInput(null)).toThrow()
    expect(() => toSaveInput('save')).toThrow()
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
    expect(() =>
      toFollowInput({ did: 'did:plc:venue', following: 1 }),
    ).toThrow()
    expect(() => toFollowInput({ did: 'did:plc:venue' })).toThrow()
    expect(() => toFollowInput(undefined)).toThrow()
  })
})

describe('toEarlierInput (VEN-1103)', () => {
  it('passes a cursor through and treats everything else as a first page', () => {
    expect(toEarlierInput({ cursor: 'v1|1|1|2|at://x' })).toEqual({
      cursor: 'v1|1|1|2|at://x',
    })
    expect(toEarlierInput({})).toEqual({})
    expect(toEarlierInput(undefined)).toEqual({})
    expect(toEarlierInput(null)).toEqual({})
    expect(toEarlierInput({ cursor: '  ' })).toEqual({})
    expect(toEarlierInput({ cursor: ' v1|x ' })).toEqual({ cursor: 'v1|x' })
    expect(toEarlierInput({ cursor: 7 })).toEqual({ cursor: '7' })
    expect(toEarlierInput({ cursor: {} })).toEqual({})
  })

  it('rejects non-object input instead of crashing', () => {
    expect(() => toEarlierInput('page2')).toThrow()
  })
})
