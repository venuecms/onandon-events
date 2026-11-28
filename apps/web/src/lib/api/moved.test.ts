import { afterEach, describe, expect, it, vi } from 'vitest'
import { movedToApi } from './moved'

// The real base-url reader, driven through the two variables a deployment
// sets: which of them wins is half of what this handler decides.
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

  // The proxied deployment: a rewrite in front of this app sends the path to
  // the API, so reaching the handler means the rewrite is missing. A 308 at
  // our own origin would be a loop a calendar client follows until it quits.
  it('answers 404 rather than redirecting to itself', () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://events.onandon.cc')

    const response = movedToApi(request('/api/feed.xml'))

    expect(response.status).toBe(404)
  })

  // The request a serverless function receives is plain http even when the
  // viewer asked over https, so comparing origins would read the two as
  // different hosts and emit the loop the rule above exists to prevent.
  it('sees itself through a proxy that terminated the TLS', () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://events.onandon.cc')

    const response = movedToApi(
      request('/api/feed.xml', 'http://events.onandon.cc'),
    )

    expect(response.status).toBe(404)
  })

  // The one place the render's own variable is *not* preferred. A 308 may be
  // kept — RFC 7538 lets a client replace its stored URL with the target, and
  // an .ics subscription is such a client — so what goes in it has to be the
  // origin a browser is meant to reach. `API_BASE_URL` is the render's private
  // shortcut at the service, which DEPLOY.md promises stays renameable because
  // nothing publishes it.
  it('sends a subscriber to the public origin, not the render shortcut', () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://api-events.onandon.cc')
    process.env.API_BASE_URL = 'https://api-events-xyz.vercel.app'

    expect(movedToApi(request('/api/feed.xml')).headers.get('location')).toBe(
      'https://api-events.onandon.cc/api/feed.xml',
    )
  })

  // With no public origin it is the fallback, because the alternative is a 404
  // that strands every subscription the first time a rewrite lost the path.
  it('redirects to the origin a render was given when the browser has none', () => {
    vi.stubEnv('VITE_API_BASE_URL', '')
    process.env.API_BASE_URL = 'https://api-events.onandon.cc'

    const response = movedToApi(request('/api/feed.xml'))

    expect(response.status).toBe(308)
    expect(response.headers.get('location')).toBe(
      'https://api-events.onandon.cc/api/feed.xml',
    )
  })

  // A variable defined with no value is how a dashboard says "unset", and the
  // separate-origins deployment sets the browser's and not this one.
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
