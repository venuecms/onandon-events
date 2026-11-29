import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiBaseUrlFrom, publicApiBaseUrl } from './base-url'

// Every caller joins a rooted path onto this, so the one thing worth asserting
// is that it never ends in a slash — `https://api.host//api/v2/media/…` is a
// path the service does not serve, and the symptom is images that silently
// stop loading while every /v1 call works.

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('publicApiBaseUrl', () => {
  it('is empty when nothing is configured, which is same-origin', () => {
    vi.stubEnv('VITE_API_BASE_URL', '')
    expect(publicApiBaseUrl()).toBe('')
  })

  it('passes a bare origin through', () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://api-events.onandon.cc')
    expect(publicApiBaseUrl()).toBe('https://api-events.onandon.cc')
  })

  it('strips the trailing slash an operator may have pasted', () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://api-events.onandon.cc//')
    expect(publicApiBaseUrl()).toBe('https://api-events.onandon.cc')
  })

  // A dashboard field invites a bare hostname, and left as typed it is a
  // relative path: every browser call would go to this app's own origin under
  // a path it does not serve, while SSR — which joins its own absolute base —
  // kept working. Loopback gets http, so a dev base does not come back Secure.
  it('adds the scheme a bare hostname is missing', () => {
    vi.stubEnv('VITE_API_BASE_URL', 'api-events.onandon.cc')
    expect(publicApiBaseUrl()).toBe('https://api-events.onandon.cc')
    vi.stubEnv('VITE_API_BASE_URL', 'localhost:3001')
    expect(publicApiBaseUrl()).toBe('http://localhost:3001')
  })

  // Same origin with a prefix, which is what a rewrite mounted under a path
  // wants. A host is not what it says, so a host is not what it must become.
  it('keeps a rooted path as the prefix it is', () => {
    vi.stubEnv('VITE_API_BASE_URL', '/api/')
    expect(publicApiBaseUrl()).toBe('/api')
  })

  it('falls back to same-origin rather than issuing calls at a non-URL', () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://')
    expect(publicApiBaseUrl()).toBe('')
  })

  it('reads whitespace as unset, which is what a cleared field leaves', () => {
    vi.stubEnv('VITE_API_BASE_URL', '   ')
    expect(publicApiBaseUrl()).toBe('')
  })
})

describe('apiBaseUrlFrom', () => {
  it('prefers its own value, which is the shortcut past the proxy', () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://api-events.onandon.cc')
    expect(apiBaseUrlFrom('http://127.0.0.1:8080')).toBe(
      'http://127.0.0.1:8080',
    )
  })

  it('strips its trailing slash too', () => {
    expect(apiBaseUrlFrom('https://api-events.onandon.cc/')).toBe(
      'https://api-events.onandon.cc',
    )
  })

  // A variable defined with no value is how a dashboard says "unset". Keeping
  // the empty string would skip the browser's origin, which in the
  // separate-origins deployment is the only one configured.
  it('reads an empty value as unset, not as same-origin', () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://api-events.onandon.cc')
    expect(apiBaseUrlFrom('')).toBe('https://api-events.onandon.cc')
    expect(apiBaseUrlFrom(undefined)).toBe('https://api-events.onandon.cc')
  })

  it('is empty when neither is set', () => {
    vi.stubEnv('VITE_API_BASE_URL', '')
    expect(apiBaseUrlFrom(undefined)).toBe('')
  })
})
