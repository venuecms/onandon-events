import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestIsSecure, sessionIdFrom } from './request.ts'

function request(init: { url?: string; cookie?: string }) {
  return new Request(init.url ?? 'https://atoll.events/', {
    headers: init.cookie === undefined ? {} : { cookie: init.cookie },
  })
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
    stubEnv({ APP_URL: 'https://atoll.events' })
    expect(requestIsSecure(request({ url: 'http://internal/cb' }))).toBe(true)
  })

  it('is not secure for plain http everywhere', () => {
    stubEnv({ APP_URL: 'localhost:3000' })
    expect(requestIsSecure(request({ url: 'http://localhost:3000/cb' }))).toBe(
      false,
    )
  })

  // A caller outside the fetch types can hand in anything; an unparseable url
  // must leave the deployment's own scheme deciding rather than throw out of
  // a session read.
  it('falls back to the deployment for a url that does not parse', () => {
    stubEnv({ APP_URL: 'https://atoll.events' })
    expect(requestIsSecure({ url: 'not a url', headers: new Headers() })).toBe(
      true,
    )
    stubEnv({})
    expect(requestIsSecure({ url: 'not a url', headers: new Headers() })).toBe(
      false,
    )
  })
})
