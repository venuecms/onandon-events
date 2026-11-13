import { describe, expect, it } from 'vitest'
import { cookieValue } from './cookies.ts'

describe('cookieValue', () => {
  it('reads a named cookie out of a header', () => {
    expect(cookieValue('a=1; atoll_sid=abc; b=2', 'atoll_sid')).toBe('abc')
  })

  it('answers undefined for a header that does not carry it', () => {
    expect(cookieValue('a=1; b=2', 'atoll_sid')).toBeUndefined()
  })

  it('answers undefined with no header at all', () => {
    expect(cookieValue(null, 'atoll_sid')).toBeUndefined()
    expect(cookieValue(undefined, 'atoll_sid')).toBeUndefined()
    expect(cookieValue('', 'atoll_sid')).toBeUndefined()
  })

  it('tolerates the spacing a client chooses', () => {
    expect(cookieValue('atoll_sid=abc', 'atoll_sid')).toBe('abc')
    expect(cookieValue('a=1;atoll_sid=abc', 'atoll_sid')).toBe('abc')
    expect(cookieValue('a=1;   atoll_sid=abc  ; b=2', 'atoll_sid')).toBe('abc')
  })

  it('percent-decodes the value', () => {
    expect(cookieValue('loc=%7B%22kind%22%3A%22anywhere%22%7D', 'loc')).toBe(
      '{"kind":"anywhere"}',
    )
  })

  // The one input a viewer edits by hand, so a bad escape has to read as the
  // raw value — which then fails whatever guard the caller applies — rather
  // than throwing out of a session lookup.
  it('leaves a malformed escape alone instead of throwing', () => {
    expect(cookieValue('atoll_sid=%E0%A4%A', 'atoll_sid')).toBe('%E0%A4%A')
  })

  // One header can carry the same name twice under different Path or Domain
  // scopes. First wins, which is what the framework helper this replaced did.
  it('takes the first of a repeated cookie', () => {
    expect(cookieValue('atoll_sid=first; atoll_sid=second', 'atoll_sid')).toBe(
      'first',
    )
  })

  it('does not match a name that merely ends with the one asked for', () => {
    expect(cookieValue('not_atoll_sid=abc', 'atoll_sid')).toBeUndefined()
  })

  it('reads a cookie whose value is empty', () => {
    expect(cookieValue('atoll_sid=; a=1', 'atoll_sid')).toBe('')
  })

  it('skips a pair with no value at all', () => {
    expect(cookieValue('atoll_sid; a=1', 'atoll_sid')).toBeUndefined()
  })
})
