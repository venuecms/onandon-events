import { afterEach, describe, expect, it, vi } from 'vitest'
import { movedToApi } from './moved'

afterEach(() => {
  delete process.env.API_BASE_URL
  vi.unstubAllEnvs()
})

function request(path: string, origin = 'https://events.onandon.cc'): Request {
  return new Request(`${origin}${path}`)
}

describe('movedToApi', () => {
  it('redirects permanently to the same path on the API origin', () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://api-events.onandon.cc')

    const response = movedToApi(request('/api/calendar.ics?did=did:plc:a'))

    expect(response.status).toBe(308)
    expect(response.headers.get('location')).toBe(
      'https://api-events.onandon.cc/api/calendar.ics?did=did:plc:a',
    )
  })

  it('does not let a redirect be cached, since config decides it', () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://api-events.onandon.cc')

    expect(
      movedToApi(request('/api/feed.xml')).headers.get('cache-control'),
    ).toBe('no-store')
  })

  it('answers 404 rather than redirecting to itself', () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://events.onandon.cc')

    const response = movedToApi(request('/api/feed.xml'))

    expect(response.status).toBe(404)
  })

  it('sees itself through a proxy that terminated the TLS', () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://events.onandon.cc')

    const response = movedToApi(
      request('/api/feed.xml', 'http://events.onandon.cc'),
    )

    expect(response.status).toBe(404)
  })

  it('sends a subscriber to the public origin, not the render shortcut', () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://api-events.onandon.cc')
    process.env.API_BASE_URL = 'https://api-events-xyz.vercel.app'

    expect(movedToApi(request('/api/feed.xml')).headers.get('location')).toBe(
      'https://api-events.onandon.cc/api/feed.xml',
    )
  })

  it('redirects to the origin a render was given when the browser has none', () => {
    vi.stubEnv('VITE_API_BASE_URL', '')
    process.env.API_BASE_URL = 'https://api-events.onandon.cc'

    const response = movedToApi(request('/api/feed.xml'))

    expect(response.status).toBe(308)
    expect(response.headers.get('location')).toBe(
      'https://api-events.onandon.cc/api/feed.xml',
    )
  })

  it('falls back to the browser origin when its own variable is empty', () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://api-events.onandon.cc')
    process.env.API_BASE_URL = ''

    expect(movedToApi(request('/api/feed.xml')).status).toBe(308)
  })

  it('answers 404 when no API origin is configured at all', async () => {
    vi.stubEnv('VITE_API_BASE_URL', '')

    const response = movedToApi(request('/api/calendar.ics'))

    expect(response.status).toBe(404)
    expect(await response.text()).toContain('/api/calendar.ics')
  })
})
