import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestIsSecure, sessionIdFrom } from './request.ts'

function request(init: {
  url?: string
  cookie?: string
  forwardedProto?: string
}) {
  const headers: Record<string, string> = {}
  if (init.cookie !== undefined) headers.cookie = init.cookie
  if (init.forwardedProto !== undefined) {
    headers['x-forwarded-proto'] = init.forwardedProto
  }
  return new Request(init.url ?? 'https://events.onandon.cc/', { headers })
}

function stubEnv(vars: Record<string, string | undefined>) {
  // Pin every variable appUrl() reads so ambient Vercel/dev env can't leak
  // into assertions.
  const all: Record<string, string | undefined> = {
    APP_URL: undefined,
    VERCEL_ENV: undefined,
    VERCEL_PROJECT_PRODUCTION_URL: undefined,
    VERCEL_URL: undefined,
    ...vars,
  }
  for (const [key, value] of Object.entries(all)) {
    vi.stubEnv(key, value)
  }
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('sessionIdFrom', () => {
  it('reads the sid a real Request carries', () => {
    expect(
      sessionIdFrom(request({ cookie: 'atoll_location=x; atoll_sid=abc' })),
    ).toBe('abc')
  })

  it('answers undefined with no cookie header at all', () => {
    expect(sessionIdFrom(request({}))).toBeUndefined()
  })

  it('answers undefined when the header carries no session', () => {
    expect(sessionIdFrom(request({ cookie: 'atoll_location=x' }))).toBe(
      undefined,
    )
  })
})

describe('requestIsSecure', () => {
  it('is secure for a request that arrived over https', () => {
    stubEnv({})
    expect(
      requestIsSecure(request({ url: 'https://preview.example/cb' })),
    ).toBe(true)
  })

  it('is secure over http when the deployment itself is https', () => {
    stubEnv({ APP_URL: 'https://events.onandon.cc' })
    expect(requestIsSecure(request({ url: 'http://internal/cb' }))).toBe(true)
  })

  it('is not secure for plain http everywhere', () => {
    stubEnv({ APP_URL: 'localhost:3000' })
    expect(requestIsSecure(request({ url: 'http://localhost:3000/cb' }))).toBe(
      false,
    )
  })

  // The proxy case: TLS terminates upstream, so the request arriving here is
  // plain http and only this header says the viewer is on https. Without it
  // the session cookie would ship unmarked on any deployment APP_URL does not
  // already pin to https.
  it('trusts x-forwarded-proto over the url it arrived on', () => {
    stubEnv({})
    expect(
      requestIsSecure(
        request({ url: 'http://internal/cb', forwardedProto: 'https' }),
      ),
    ).toBe(true)
  })

  it('reads a forwarded http as insecure even over an https url', () => {
    stubEnv({})
    expect(
      requestIsSecure(
        request({ url: 'https://internal/cb', forwardedProto: 'http' }),
      ),
    ).toBe(false)
  })

  it('still lets an https deployment win over a forwarded http', () => {
    stubEnv({ APP_URL: 'https://events.onandon.cc' })
    expect(
      requestIsSecure(
        request({ url: 'http://internal/cb', forwardedProto: 'http' }),
      ),
    ).toBe(true)
  })

  it('ignores a forwarded value that names neither scheme', () => {
    stubEnv({})
    expect(
      requestIsSecure(
        request({ url: 'https://preview.example/cb', forwardedProto: 'ftp' }),
      ),
    ).toBe(true)
  })

  // A caller outside the fetch types can hand in anything; an unparseable url
  // must leave the deployment's own scheme deciding rather than throw out of
  // a session read.
  it('falls back to the deployment for a url that does not parse', () => {
    stubEnv({ APP_URL: 'https://events.onandon.cc' })
    expect(requestIsSecure({ url: 'not a url', headers: new Headers() })).toBe(
      true,
    )
    stubEnv({})
    expect(requestIsSecure({ url: 'not a url', headers: new Headers() })).toBe(
      false,
    )
  })
})
