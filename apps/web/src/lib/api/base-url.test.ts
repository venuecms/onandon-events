import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiBaseUrlFrom, publicApiBaseUrl } from './base-url'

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

  it('adds the scheme a bare hostname is missing', () => {
    vi.stubEnv('VITE_API_BASE_URL', 'api-events.onandon.cc')
    expect(publicApiBaseUrl()).toBe('https://api-events.onandon.cc')
    vi.stubEnv('VITE_API_BASE_URL', 'localhost:3001')
    expect(publicApiBaseUrl()).toBe('http://localhost:3001')
  })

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
