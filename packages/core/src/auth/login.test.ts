import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OAuthResolverError } from '@atproto/oauth-client-node'
import type { AtprotoDid } from '@atproto/oauth-client-node'
import { startLogin } from './login.ts'
import type { LoginDeps } from './login.ts'

const DID: AtprotoDid = 'did:plc:urqehlh7mtzmazpzonvctckk'
const SOME_DID = `did:plc:${'a'.repeat(24)}`
const AUTHORIZE_URL = new URL('https://bsky.social/oauth/authorize?x=1')

function deps(overrides: Partial<LoginDeps> = {}): LoginDeps {
  return {
    resolveHandle: async () => DID,
    authorize: async () => AUTHORIZE_URL,
    ...overrides,
  }
}

const rejectsAtIdentity = () =>
  Promise.reject(
    new OAuthResolverError('Failed to resolve identity: alice.bsky.social'),
  )

const rejectsAtOurEnd = () =>
  Promise.reject(new Error('OAuth "invalid_client_metadata" error: ...'))

afterEach(() => {
  vi.restoreAllMocks()
})

describe('startLogin', () => {
  it('returns the authorization url for a resolvable handle', async () => {
    await expect(
      startLogin('alice.bsky.social', undefined, deps()),
    ).resolves.toEqual({
      ok: true,
      url: AUTHORIZE_URL.toString(),
    })
  })

  it('rejects input that is not a handle or a DID', async () => {
    const authorize = vi.fn(async () => AUTHORIZE_URL)

    await expect(
      startLogin('alice', undefined, deps({ authorize })),
    ).resolves.toEqual({
      ok: false,
      error: 'invalid-handle',
    })
    expect(authorize).not.toHaveBeenCalled()
  })

  it('threads returnTo through as the OAuth state parameter', async () => {
    const authorize = vi.fn(async () => AUTHORIZE_URL)

    await startLogin('alice.bsky.social', '/welcome', deps({ authorize }))

    expect(authorize).toHaveBeenCalledWith('alice.bsky.social', '/welcome')
  })

  it('sends no state when there is nowhere to return to', async () => {
    const authorize = vi.fn(async () => AUTHORIZE_URL)

    await startLogin('alice.bsky.social', undefined, deps({ authorize }))

    expect(authorize).toHaveBeenCalledWith('alice.bsky.social', undefined)
  })

  it('does not resolve the handle at all when sign-in succeeds', async () => {
    const resolveHandle = vi.fn(async () => DID)

    await expect(
      startLogin('alice.bsky.social', undefined, deps({ resolveHandle })),
    ).resolves.toEqual({ ok: true, url: AUTHORIZE_URL.toString() })
    expect(resolveHandle).not.toHaveBeenCalled()
  })

  describe('when authorize fails on our side of the flow', () => {
    beforeEach(() => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
    })

    it('says so without blaming the handle', async () => {
      await expect(
        startLogin(
          'alice.bsky.social',
          undefined,
          deps({ authorize: rejectsAtOurEnd }),
        ),
      ).resolves.toEqual({ ok: false, error: 'unavailable' })
    })

    it('does not spend a lookup narrowing down a failure that is not theirs', async () => {
      const resolveHandle = vi.fn(async () => DID)

      await startLogin(
        'alice.bsky.social',
        undefined,
        deps({ resolveHandle, authorize: rejectsAtOurEnd }),
      )

      expect(resolveHandle).not.toHaveBeenCalled()
    })

    it('reports a DID the same way', async () => {
      await expect(
        startLogin(SOME_DID, undefined, deps({ authorize: rejectsAtOurEnd })),
      ).resolves.toEqual({ ok: false, error: 'unavailable' })
    })
  })

  describe('when authorize fails on the user side of the flow', () => {
    beforeEach(() => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
    })

    it('normalizes the input before using it', async () => {
      const resolveHandle = vi.fn(async () => DID)
      const authorize = vi.fn(rejectsAtIdentity)

      await startLogin(
        ' @Alice.Bsky.Social ',
        undefined,
        deps({ resolveHandle, authorize }),
      )

      expect(authorize).toHaveBeenCalledWith('alice.bsky.social', undefined)
      expect(resolveHandle).toHaveBeenCalledWith(
        'alice.bsky.social',
        expect.anything(),
      )
    })

    it('bounds the diagnostic lookup with an abort signal', async () => {
      const resolveHandle = vi.fn<LoginDeps['resolveHandle']>(async () => DID)

      await startLogin(
        'alice.bsky.social',
        undefined,
        deps({ resolveHandle, authorize: rejectsAtIdentity }),
      )

      expect(resolveHandle.mock.calls[0]?.[1]?.signal).toBeInstanceOf(
        AbortSignal,
      )
    })

    it('reports an unresolvable handle as a resolution failure', async () => {
      await expect(
        startLogin(
          'nope.example.com',
          undefined,
          deps({
            resolveHandle: async () => null,
            authorize: rejectsAtIdentity,
          }),
        ),
      ).resolves.toEqual({ ok: false, error: 'resolve-failed' })
    })

    it('blames the account, not the typing, when the handle does resolve', async () => {
      await expect(
        startLogin(
          'alice.bsky.social',
          undefined,
          deps({ authorize: rejectsAtIdentity }),
        ),
      ).resolves.toEqual({ ok: false, error: 'start-failed' })
    })

    it('claims nothing either way for a DID', async () => {
      await expect(
        startLogin(SOME_DID, undefined, deps({ authorize: rejectsAtIdentity })),
      ).resolves.toEqual({ ok: false, error: 'start-failed' })
    })

    it('falls back to the neutral message when resolution is broken too', async () => {
      await expect(
        startLogin(
          'alice.bsky.social',
          undefined,
          deps({
            resolveHandle: () => Promise.reject(new Error('dns unavailable')),
            authorize: rejectsAtIdentity,
          }),
        ),
      ).resolves.toEqual({ ok: false, error: 'unavailable' })
    })
  })
})
