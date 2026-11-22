import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OAuthCallbackError } from '@atproto/oauth-client-node'
import { InMemoryAuthKv } from './kv.ts'
import type { AuthKv } from './kv.ts'
import { getAppSession } from './app-session.ts'

import type * as OAuth from './oauth.ts'

const kv: AuthKv = new InMemoryAuthKv()
const callback =
  vi.fn<
    (
      params: URLSearchParams,
    ) => Promise<{ session: unknown; state: string | null }>
  >()

vi.mock('./oauth.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof OAuth>()),
  getAuthKv: () => kv,
  getOAuthClient: () => ({ callback }),
}))

const { completeOAuthCallback } = await import('./callback.ts')

const DID = 'did:plc:viewer'

/**
 * An OAuth session as `Agent` consumes one: a did and a fetch handler. The
 * profile fetch goes through it, which is what lets the success path be
 * exercised for real rather than only its catch.
 */
function oauthSession(profile: Record<string, unknown> | 'fail') {
  return {
    did: DID,
    serverMetadata: {},
    fetchHandler: () =>
      profile === 'fail'
        ? Promise.reject(new Error('appview down'))
        : Promise.resolve(
            new Response(JSON.stringify(profile), {
              headers: { 'content-type': 'application/json' },
            }),
          ),
  }
}

function request(search: string) {
  return new Request(`https://events.onandon.cc/oauth/callback${search}`)
}

beforeEach(() => {
  vi.stubEnv('APP_URL', 'https://events.onandon.cc')
  callback.mockReset()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('completeOAuthCallback', () => {
  it('mints a session cookie and lands the viewer where the login started', async () => {
    callback.mockResolvedValue({
      session: oauthSession({
        did: DID,
        handle: 'viewer.bsky.social',
        displayName: 'Viewer',
      }),
      state: '/saved',
    })

    const { location, setCookie } = await completeOAuthCallback(
      request('?code=abc&state=%2Fsaved'),
    )

    expect(location).toBe('/saved')
    expect(setCookie).toMatch(
      /^atoll_sid=[A-Za-z0-9_-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure$/,
    )
    const sid = /atoll_sid=([^;]+)/.exec(setCookie ?? '')?.[1] ?? ''
    expect(await getAppSession(kv, sid)).toEqual({
      did: DID,
      handle: 'viewer.bsky.social',
      displayName: 'Viewer',
      avatarUrl: undefined,
    })
  })

  it('hands the OAuth client the callback parameters off the request url', async () => {
    callback.mockResolvedValue({ session: oauthSession('fail'), state: null })

    await completeOAuthCallback(
      request('?code=abc&state=xyz&iss=https%3A%2F%2Fp'),
    )

    expect(callback.mock.calls[0][0].get('code')).toBe('abc')
    expect(callback.mock.calls[0][0].get('iss')).toBe('https://p')
  })

  // Cosmetic, so it must not cost the viewer their session.
  it('signs the viewer in under their did when the profile fetch fails', async () => {
    callback.mockResolvedValue({ session: oauthSession('fail'), state: null })

    const { location, setCookie } = await completeOAuthCallback(
      request('?code=abc'),
    )

    expect(location).toBe('/')
    const sid = /atoll_sid=([^;]+)/.exec(setCookie ?? '')?.[1] ?? ''
    expect(await getAppSession(kv, sid)).toEqual({ did: DID, handle: DID })
  })

  it('refuses a returnTo that is not an app-internal path', async () => {
    callback.mockResolvedValue({
      session: oauthSession({ did: DID, handle: 'viewer.bsky.social' }),
      state: 'https://evil.example/',
    })

    const { location } = await completeOAuthCallback(request('?code=abc'))

    expect(location).toBe('/')
  })

  it('sends a failed callback back to login with no cookie', async () => {
    callback.mockRejectedValue(new Error('state store down'))

    const { location, setCookie } = await completeOAuthCallback(
      request('?code=abc'),
    )

    expect(location).toBe('/login?error=oauth')
    expect(setCookie).toBeUndefined()
  })

  // The destination survives the failure, so the retry offered on /login still
  // lands the viewer where they were going.
  it('carries the original destination through a failed callback', async () => {
    callback.mockRejectedValue(
      new OAuthCallbackError(new URLSearchParams(), undefined, '/saved'),
    )

    const { location } = await completeOAuthCallback(request('?code=abc'))

    expect(location).toBe('/login?error=oauth&returnTo=%2Fsaved')
  })

  it('omits Secure from the session cookie on an insecure deployment', async () => {
    vi.stubEnv('APP_URL', 'http://localhost:3000')
    callback.mockResolvedValue({ session: oauthSession('fail'), state: null })

    const { setCookie } = await completeOAuthCallback(
      new Request('http://localhost:3000/oauth/callback?code=abc'),
    )

    expect(setCookie).not.toContain('Secure')
  })
})
