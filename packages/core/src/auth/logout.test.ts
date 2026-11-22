import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InMemoryAuthKv } from './kv.ts'
import type { AuthKv } from './kv.ts'
import { createAppSession, getAppSession } from './app-session.ts'
import { createSessionStore } from './oauth-stores.ts'

import type * as OAuth from './oauth.ts'

const kv: AuthKv = new InMemoryAuthKv()
const revoke = vi.fn<(did: string) => Promise<void>>()

vi.mock('./oauth.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof OAuth>()),
  getAuthKv: () => kv,
  getOAuthClient: () => ({ revoke }),
}))

const { logout } = await import('./logout.ts')

const USER = { did: 'did:plc:viewer', handle: 'viewer.bsky.social' }
const CLEARED = 'atoll_sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure'

function request(cookie?: string) {
  return new Request('https://events.onandon.cc/', {
    headers: cookie === undefined ? {} : { cookie },
  })
}

beforeEach(() => {
  vi.stubEnv('APP_URL', 'https://events.onandon.cc')
  revoke.mockReset()
  revoke.mockResolvedValue(undefined)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('logout', () => {
  it('drops the app session, revokes the grant, and clears the cookie', async () => {
    const sid = await createAppSession(kv, USER)
    await createSessionStore(kv).set(USER.did, {
      dpopKey: {},
      tokenSet: {},
    } as never)

    const { setCookie } = await logout(request(`atoll_sid=${sid}`))

    expect(setCookie).toBe(CLEARED)
    expect(await getAppSession(kv, sid)).toBeNull()
    expect(revoke).toHaveBeenCalledWith(USER.did)
    expect(await createSessionStore(kv).get(USER.did)).toBeUndefined()
  })

  it('clears the cookie with no session cookie to act on', async () => {
    const { setCookie } = await logout(request())

    expect(setCookie).toBe(CLEARED)
    expect(revoke).not.toHaveBeenCalled()
  })

  // The viewer is signed out from their point of view whatever the store did,
  // so the cookie is not conditional on any of it.
  it('clears the cookie even when upstream revocation fails', async () => {
    const sid = await createAppSession(kv, USER)
    revoke.mockRejectedValue(new Error('PDS down'))

    const { setCookie } = await logout(request(`atoll_sid=${sid}`))

    expect(setCookie).toBe(CLEARED)
    expect(await getAppSession(kv, sid)).toBeNull()
  })

  it('clears the cookie even when the session store is unreachable', async () => {
    const broken: AuthKv = {
      get: () => Promise.reject(new Error('redis down')),
      set: () => Promise.reject(new Error('redis down')),
      del: () => Promise.reject(new Error('redis down')),
    }
    const oauth = await import('./oauth.ts')
    vi.spyOn(oauth, 'getAuthKv').mockReturnValue(broken)

    const { setCookie } = await logout(request('atoll_sid=whatever'))

    expect(setCookie).toBe(CLEARED)
  })

  it('omits Secure on an insecure deployment', async () => {
    vi.stubEnv('APP_URL', 'http://localhost:3000')

    const { setCookie } = await logout(
      new Request('http://localhost:3000/', {
        headers: { cookie: 'atoll_sid=x' },
      }),
    )

    expect(setCookie).toBe(
      'atoll_sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0',
    )
  })
})
