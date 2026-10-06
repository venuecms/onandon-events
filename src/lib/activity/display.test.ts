import { describe, expect, it } from 'vitest'
import { activityPhrase } from './display'

describe('activityPhrase', () => {
  it('names the actor by display name, then handle, then Someone', () => {
    expect(
      activityPhrase('going', {
        profile: { displayName: 'Alice', handle: 'alice.test' },
      }),
    ).toBe('Alice is going to:')
    expect(
      activityPhrase('interested', { profile: { handle: 'alice.test' } }),
    ).toBe('@alice.test is interested in:')
    expect(activityPhrase('going', { profile: null })).toBe(
      'Someone is going to:',
    )
  })

  it('phrases a quoting post about the actor (VEN-867)', () => {
    expect(
      activityPhrase('posted', {
        profile: { displayName: 'Alice', handle: 'alice.test' },
      }),
    ).toBe('Alice posted about:')
    expect(activityPhrase('posted', { profile: null })).toBe(
      'Someone posted about:',
    )
  })
})
