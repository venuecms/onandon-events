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
