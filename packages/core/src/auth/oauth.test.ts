import { afterEach, describe, expect, it, vi } from 'vitest'
import { appUrl, isSecureContext } from './oauth.ts'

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

describe('appUrl', () => {
  it('returns APP_URL verbatim when it carries a scheme', () => {
    stubEnv({ APP_URL: 'https://events.onandon.cc' })
    expect(appUrl()).toBe('https://events.onandon.cc')
  })

  it('assumes https for scheme-less public hosts', () => {
    stubEnv({ APP_URL: 'events.onandon.cc' })
    expect(appUrl()).toBe('https://events.onandon.cc')
  })

  it('assumes http for scheme-less loopback hosts', () => {
    // https here would mark dev "secure", emit Secure cookies over http,
    // and silently break every local login.
    stubEnv({ APP_URL: 'localhost:3000' })
    expect(appUrl()).toBe('http://localhost:3000')
    stubEnv({ APP_URL: '127.0.0.1:3000' })
    expect(appUrl()).toBe('http://127.0.0.1:3000')
  })

  it('ignores an unparseable APP_URL instead of throwing later', () => {
    stubEnv({ APP_URL: 'https://' })
    expect(appUrl()).toBeUndefined()
  })

  it('uses the production alias on Vercel production', () => {
    stubEnv({
      VERCEL_ENV: 'production',
      VERCEL_PROJECT_PRODUCTION_URL: 'events.onandon.cc',
      VERCEL_URL: 'deploy-abc123.vercel.app',
    })
    expect(appUrl()).toBe('https://events.onandon.cc')
  })

  it('uses the deployment url on previews', () => {
    stubEnv({
      VERCEL_ENV: 'preview',
      VERCEL_PROJECT_PRODUCTION_URL: 'events.onandon.cc',
      VERCEL_URL: 'deploy-abc123.vercel.app',
    })
    expect(appUrl()).toBe('https://deploy-abc123.vercel.app')
  })

  it('returns undefined with no deployment config', () => {
    stubEnv({})
    expect(appUrl()).toBeUndefined()
  })
})

describe('isSecureContext', () => {
  it('is secure when the deployment url is https', () => {
    stubEnv({ APP_URL: 'https://events.onandon.cc' })
    expect(isSecureContext()).toBe(true)
  })

  it('is secure when the request arrived over https', () => {
    stubEnv({})
    expect(isSecureContext(new URL('https://preview.example/cb'))).toBe(true)
  })

  it('is not secure for plain http everywhere', () => {
    stubEnv({ APP_URL: 'localhost:3000' })
    expect(isSecureContext(new URL('http://localhost:3000/cb'))).toBe(false)
  })
})
