import { afterEach, describe, expect, it, vi } from 'vitest'
import { publicApiBaseUrl } from './base-url'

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
