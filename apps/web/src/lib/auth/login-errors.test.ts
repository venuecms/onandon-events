import { describe, expect, it } from 'vitest'
import { en } from '#/lib/i18n/messages'
import { isLoginErrorCode, LOGIN_ERROR_KEYS } from '#/lib/auth/login-errors'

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
    for (const key of ['__proto__', 'constructor', 'toString', 'valueOf']) {
      expect(isLoginErrorCode(key)).toBe(false)
    }
  })
})

describe('LOGIN_ERROR_MESSAGES', () => {
  it('does not blame the handle for failures on our side', () => {
    expect(LOGIN_ERROR_MESSAGES.unavailable).not.toMatch(/spelling/i)
    expect(LOGIN_ERROR_MESSAGES['resolve-failed']).toMatch(/spelling/i)
  })

  it('commits to neither outcome when it cannot tell them apart', () => {
    const message = LOGIN_ERROR_MESSAGES['start-failed']
    expect(message).not.toMatch(/spelling/i)
    expect(message).not.toMatch(/in a moment/i)
    expect(message).toMatch(/may be temporary/i)
  })
})
