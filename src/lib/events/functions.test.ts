import { describe, expect, it } from 'vitest'
import { toEventFilters } from './functions'

describe('toEventFilters', () => {
  it('passes through trimmed string params', () => {
    expect(
      toEventFilters({ q: ' techno ', location: 'Berlin', tag: 'music' }),
    ).toEqual({
      q: 'techno',
      location: 'Berlin',
      mode: undefined,
      tag: 'music',
      artist: undefined,
      lat: undefined,
      lng: undefined,
      radius: undefined,
    })
  })

  it('drops non-string and empty params', () => {
    const out = toEventFilters({
      q: 42,
      location: '',
      mode: '   ',
      tag: null,
      artist: ['x'],
      lat: '52.5',
    })
    expect(out.q).toBeUndefined()
    expect(out.location).toBeUndefined()
    expect(out.mode).toBeUndefined()
    expect(out.tag).toBeUndefined()
    expect(out.artist).toBeUndefined()
    expect(out.lat).toBe('52.5')
  })
})
