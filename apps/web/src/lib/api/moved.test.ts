import { afterEach, describe, expect, it, vi } from 'vitest'
import { movedToApi } from './moved'
import { publicApiBaseUrl } from './base-url'

vi.mock('./base-url', () => ({ publicApiBaseUrl: vi.fn() }))

afterEach(() => {
  delete process.env.API_BASE_URL
})

function request(path: string, origin = 'https://events.onandon.cc'): Request {
  return new Request(`${origin}${path}`)
}

afterEach(() => {
  vi.resetAllMocks()
})

describe('movedToApi', () => {
  it('redirects permanently to the same path on the API origin', () => {
    vi.mocked(publicApiBaseUrl).mockReturnValue('https://api-events.onandon.cc')

    const response = movedToApi(request('/api/calendar.ics?did=did:plc:a'))

    expect(response.status).toBe(308)
    expect(response.headers.get('location')).toBe(
      'https://api-events.onandon.cc/api/calendar.ics?did=did:plc:a',
    )
  })

  it('does not let a redirect be cached, since config decides it', () => {
    vi.mocked(publicApiBaseUrl).mockReturnValue('https://api-events.onandon.cc')

    expect(
      movedToApi(request('/api/feed.xml')).headers.get('cache-control'),
    ).toBe('no-store')
  })

  // The proxied deployment: a rewrite in front of this app sends the path to
  // the API, so reaching the handler means the rewrite is missing. A 308 at
  // our own origin would be a loop a calendar client follows until it quits.
  it('answers 404 rather than redirecting to itself', () => {
    vi.mocked(publicApiBaseUrl).mockReturnValue('https://events.onandon.cc')

    const response = movedToApi(request('/api/feed.xml'))

    expect(response.status).toBe(404)
  })

  // The request a serverless function receives is plain http even when the
  // viewer asked over https, so comparing origins would read the two as
  // different hosts and emit the loop the rule above exists to prevent.
  it('sees itself through a proxy that terminated the TLS', () => {
    vi.mocked(publicApiBaseUrl).mockReturnValue('https://events.onandon.cc')

    const response = movedToApi(
      request('/api/feed.xml', 'http://events.onandon.cc'),
    )

    expect(response.status).toBe(404)
  })

  // This runs on the server, where the render's own variable is the better
  // answer: in the proxied deployment the browser's is empty, and 404ing on
  // that would strand every subscription the first time a rewrite lost.
  it('redirects to the origin a render was given when the browser has none', () => {
    vi.mocked(publicApiBaseUrl).mockReturnValue('')
    process.env.API_BASE_URL = 'https://api-events.onandon.cc'

    const response = movedToApi(request('/api/feed.xml'))

    expect(response.status).toBe(308)
    expect(response.headers.get('location')).toBe(
      'https://api-events.onandon.cc/api/feed.xml',
    )
  })

  it('answers 404 when no API origin is configured at all', async () => {
    vi.mocked(publicApiBaseUrl).mockReturnValue('')

    const response = movedToApi(request('/api/calendar.ics'))

    expect(response.status).toBe(404)
    expect(await response.text()).toContain('/api/calendar.ics')
  })
})
