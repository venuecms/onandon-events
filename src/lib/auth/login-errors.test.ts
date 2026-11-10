import { describe, expect, it } from 'vitest'
import { en } from '#/lib/i18n/messages'
import { isLoginErrorCode, LOGIN_ERROR_KEYS } from '#/lib/auth/login-errors'

// The copy moved to the catalog in VEN-1096, so these read the English entry
// each code points at. What they are about is unchanged: which sentence a
// failure gets, and that two of them do not blame the viewer's spelling.
const LOGIN_ERROR_MESSAGES = Object.fromEntries(
  Object.entries(LOGIN_ERROR_KEYS).map(([code, key]) => [code, en[key]]),
) as Record<keyof typeof LOGIN_ERROR_KEYS, string>

describe('isLoginErrorCode', () => {
  it('accepts every code that has a message', () => {
    for (const code of Object.keys(LOGIN_ERROR_KEYS)) {
      expect(isLoginErrorCode(code)).toBe(true)
    }
  })

  it('rejects unknown codes', () => {
    expect(isLoginErrorCode('nope')).toBe(false)
    expect(isLoginErrorCode('')).toBe(false)
  })

  it('rejects inherited Object keys', () => {
    // `?error=` is attacker-controlled. With an `in` check these pass, and
    // the lookup then hands React an object (or a function) to render,
    // which throws during SSR.
    for (const key of ['__proto__', 'constructor', 'toString', 'valueOf']) {
      expect(isLoginErrorCode(key)).toBe(false)
    }
  })
})

describe('LOGIN_ERROR_MESSAGES', () => {
  it('does not blame the handle for failures on our side', () => {
    // The VEN-856 regression: every server-side fault rendered as
    // "Could not resolve that handle. Check the spelling and try again."
    expect(LOGIN_ERROR_MESSAGES.unavailable).not.toMatch(/spelling/i)
    expect(LOGIN_ERROR_MESSAGES['resolve-failed']).toMatch(/spelling/i)
  })

  it('commits to neither outcome when it cannot tell them apart', () => {
    // 'start-failed' covers a permanently misconfigured identity and a host
    // that is briefly down. Sending people back to the spelling, or
    // promising the wait is short, would each be the VEN-856 dead end from
    // a different direction.
    const message = LOGIN_ERROR_MESSAGES['start-failed']
    expect(message).not.toMatch(/spelling/i)
    expect(message).not.toMatch(/in a moment/i)
    expect(message).toMatch(/may be temporary/i)
  })
})
