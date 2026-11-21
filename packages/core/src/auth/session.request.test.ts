import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TokenRefreshError } from '@atproto/oauth-client-node'
import { InMemoryAuthKv } from './kv.ts'
import type { AuthKv } from './kv.ts'
import { createAppSession, getAppSession } from './app-session.ts'

// What the whole request-neutral refactor is for: core reads the session off a
// `Request` it is handed and reports the `Set-Cookie` it owes back, instead of
// reaching for a framework's ambient request and writing the header itself.
// The OAuth client and the KV are module singletons behind oauth.ts, so that
// is the seam the fakes go through.

import type * as OAuth from './oauth.ts'

const kv: AuthKv = new InMemoryAuthKv()
const restore = vi.fn<(did: string) => Promise<unknown>>()

vi.mock('./oauth.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof OAuth>()),
  getAuthKv: () => kv,
  getOAuthClient: () => ({ restore }),
}))

const { getAppSessionUser, getSession } = await import('./session.ts')

const USER = { did: 'did:plc:viewer', handle: 'viewer.bsky.social' }

function request(cookie?: string) {
  return new Request('https://events.onandon.cc/feed', {
    headers: cookie === undefined ? {} : { cookie },
  })
}

beforeEach(() => {
  vi.stubEnv('APP_URL', 'https://events.onandon.cc')
  restore.mockReset()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('getAppSessionUser', () => {
  it('answers the user the request cookie names', async () => {
    const sid = await createAppSession(kv, USER)
    expect(await getAppSessionUser(request(`atoll_sid=${sid}`))).toEqual(USER)
  })

  it('answers null without a session cookie', async () => {
    expect(await getAppSessionUser(request())).toBeNull()
  })

  it('answers null for a sid the store does not know', async () => {
    expect(await getAppSessionUser(request('atoll_sid=gone'))).toBeNull()
  })
})

describe('getSession', () => {
  it('resolves the viewer behind the request cookie, owing no cookie back', async () => {
    const sid = await createAppSession(kv, USER)
    restore.mockResolvedValue({
      did: USER.did,
      serverMetadata: {},
      fetchHandler: () => Promise.resolve(new Response()),
    })

    const { value, setCookie } = await getSession(request(`atoll_sid=${sid}`))

    expect(value?.did).toBe(USER.did)
    expect(setCookie).toBeUndefined()
    expect(restore).toHaveBeenCalledWith(USER.did)
  })

  it('answers null without a session cookie, and never touches the store', async () => {
    const { value, setCookie } = await getSession(request())

    expect(value).toBeNull()
    expect(setCookie).toBeUndefined()
    expect(restore).not.toHaveBeenCalled()
  })

  // The VEN-856 teardown, which is the one path that emits a cookie: a grant
  // the OAuth client has given up on takes the app session with it, and the
  // caller has to clear the browser's copy or every later request re-presents
  // a sid that resolves to nothing.
  it('ends the session and hands back the clearing cookie for a dead grant', async () => {
    const sid = await createAppSession(kv, USER)
    restore.mockRejectedValue(new TokenRefreshError(USER.did, 'revoked'))

    const { value, setCookie } = await getSession(request(`atoll_sid=${sid}`))

    expect(value).toBeNull()
    expect(setCookie).toBe(
      'atoll_sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure',
    )
    expect(await getAppSession(kv, sid)).toBeNull()
  })

  it('leaves the session alone when the restore failure is transient', async () => {
    const sid = await createAppSession(kv, USER)
    restore.mockRejectedValue(new Error('PDS timed out'))

    const { value, setCookie } = await getSession(request(`atoll_sid=${sid}`))

    expect(value).toBeNull()
    expect(setCookie).toBeUndefined()
    expect(await getAppSession(kv, sid)).toEqual(USER)
  })

  it('omits Secure from the clearing cookie on an insecure deployment', async () => {
    vi.stubEnv('APP_URL', 'http://localhost:3000')
    const sid = await createAppSession(kv, USER)
    restore.mockRejectedValue(new TokenRefreshError(USER.did, 'revoked'))

    const { setCookie } = await getSession(
      new Request('http://localhost:3000/feed', {
        headers: { cookie: `atoll_sid=${sid}` },
      }),
    )

    expect(setCookie).toBe(
      'atoll_sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0',
    )
  })
})
