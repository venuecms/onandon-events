import { describe, expect, it } from 'vitest'
import { sanitizeReturnTo } from './return-to'

describe('sanitizeReturnTo', () => {
  it('accepts app-internal absolute paths', () => {
    expect(sanitizeReturnTo('/welcome')).toBe('/welcome')
    expect(sanitizeReturnTo('/')).toBe('/')
    expect(sanitizeReturnTo('/events?city=Berlin&lat=52.5')).toBe(
      '/events?city=Berlin&lat=52.5',
    )
  })

  it('rejects anything that is not a string', () => {
    expect(sanitizeReturnTo(undefined)).toBeUndefined()
    expect(sanitizeReturnTo(null)).toBeUndefined()
    expect(sanitizeReturnTo(42)).toBeUndefined()
    expect(sanitizeReturnTo(['/welcome'])).toBeUndefined()
  })

  it('rejects absolute and scheme-relative URLs', () => {
    expect(sanitizeReturnTo('https://evil.example')).toBeUndefined()
    expect(sanitizeReturnTo('//evil.example')).toBeUndefined()
    expect(sanitizeReturnTo('javascript:alert(1)')).toBeUndefined()
    expect(sanitizeReturnTo('welcome')).toBeUndefined()
  })

  it('rejects backslash variants browsers would re-parse as host-relative', () => {
    expect(sanitizeReturnTo('/\\evil.example')).toBeUndefined()
    expect(sanitizeReturnTo('/welcome\\..')).toBeUndefined()
  })

  it('rejects control characters and header-splitting attempts', () => {
    expect(sanitizeReturnTo('/welcome\r\nSet-Cookie: x=1')).toBeUndefined()
    expect(sanitizeReturnTo('/welcome\u0000')).toBeUndefined()
  })

  it('rejects the empty string and oversized values', () => {
    expect(sanitizeReturnTo('')).toBeUndefined()
    expect(sanitizeReturnTo(`/${'a'.repeat(600)}`)).toBeUndefined()
  })

  it('rejects non-ASCII that a Location header cannot carry raw', () => {
    expect(sanitizeReturnTo('/café')).toBeUndefined()
    // The percent-encoded form of the same path is plain ASCII and fine.
    expect(sanitizeReturnTo('/caf%C3%A9')).toBe('/caf%C3%A9')
  })

  it('rejects the auth routes themselves, which would loop', () => {
    expect(sanitizeReturnTo('/login')).toBeUndefined()
    expect(sanitizeReturnTo('/login?error=oauth')).toBeUndefined()
    expect(sanitizeReturnTo('/oauth/callback')).toBeUndefined()
  })
})
