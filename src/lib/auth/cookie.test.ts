import { describe, expect, it } from 'vitest'
import {
  SESSION_COOKIE_NAME,
  clearSessionCookie,
  sessionCookie,
} from '#/lib/auth/cookie'

describe('sessionCookie', () => {
  it('sets an http-only, lax cookie with the sid', () => {
    const cookie = sessionCookie('abc123', {
      secure: false,
      maxAgeSeconds: 3600,
    })
    expect(cookie).toContain(`${SESSION_COOKIE_NAME}=abc123`)
    expect(cookie).toContain('HttpOnly')
    expect(cookie).toContain('SameSite=Lax')
    expect(cookie).toContain('Path=/')
    expect(cookie).toContain('Max-Age=3600')
    expect(cookie).not.toContain('Secure')
  })

  it('marks the cookie Secure on https deployments', () => {
    const cookie = sessionCookie('abc123', { secure: true, maxAgeSeconds: 60 })
    expect(cookie).toContain('Secure')
  })
})

describe('clearSessionCookie', () => {
  it('expires the cookie immediately', () => {
    const cookie = clearSessionCookie({ secure: false })
    expect(cookie).toContain(`${SESSION_COOKIE_NAME}=;`)
    expect(cookie).toContain('Max-Age=0')
  })
})
