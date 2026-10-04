import { createServerFn } from '@tanstack/react-start'
import {
  getCookie,
  getRequestUrl,
  setResponseHeader,
} from '@tanstack/react-start/server'
import { deleteAppSession, getAppSession } from '#/lib/auth/app-session'
import type { SessionUser } from '#/lib/auth/app-session'
import { clearSessionCookie, SESSION_COOKIE_NAME } from '#/lib/auth/cookie'
import { normalizeLoginInput } from '#/lib/auth/handle'
import { getAuthKv, getOAuthClient, isSecureContext } from '#/lib/auth/oauth'
import { createSessionStore } from '#/lib/auth/oauth-stores'
import { getSession } from '#/lib/auth/session'

/** Error codes shared between the server fns, the callback redirect, and the login UI. */
export type LoginErrorCode = 'invalid-handle' | 'resolve-failed' | 'oauth'

export type StartLoginResult =
  | { ok: true; url: string }
  | { ok: false; error: Exclude<LoginErrorCode, 'oauth'> }

/**
 * Kick off the atproto OAuth flow for a handle or DID. Returns the
 * authorization URL the browser should navigate to.
 */
export const startAtprotoLogin = createServerFn({ method: 'POST' })
  .validator((input: unknown): { handle: string } => {
    const handle = (input as { handle?: unknown } | null)?.handle
    if (typeof handle !== 'string') {
      throw new Error('expected { handle: string }')
    }
    return { handle }
  })
  .handler(async ({ data }): Promise<StartLoginResult> => {
    const identifier = normalizeLoginInput(data.handle)
    if (identifier === null) {
      return { ok: false, error: 'invalid-handle' }
    }
    try {
      const url = await getOAuthClient().authorize(identifier)
      return { ok: true, url: url.toString() }
    } catch (error) {
      console.error('atproto authorize failed', error)
      return { ok: false, error: 'resolve-failed' }
    }
  })

export const getCurrentUser = createServerFn({ method: 'GET' }).handler(
  async (): Promise<SessionUser | null> => {
    const sid = getCookie(SESSION_COOKIE_NAME)
    if (!sid) return null
    try {
      return await getAppSession(getAuthKv(), sid)
    } catch (error) {
      // An unreachable session store must not take down every page render —
      // the visitor just appears signed out until it recovers.
      console.error('session lookup failed', error)
      return null
    }
  },
)

/**
 * Whether the viewer holds a *working* OAuth session, not just an app-session
 * cookie. The login page gates on this rather than getCurrentUser: a revoked
 * or expired grant leaves the cookie alive while every feature reports
 * signed-out, and gating on the cookie would lock the user out of
 * re-authenticating.
 */
export const hasActiveSession = createServerFn({ method: 'GET' }).handler(
  async (): Promise<boolean> => (await getSession()) !== null,
)

const REVOKE_TIMEOUT_MS = 2000

export const logout = createServerFn({ method: 'POST' }).handler(
  async (): Promise<void> => {
    const sid = getCookie(SESSION_COOKIE_NAME)
    try {
      if (sid) {
        const kv = getAuthKv()
        // Sequential on purpose: if DEL raced ahead of GET the user would
        // come back null and upstream revocation would be skipped.
        const user = await getAppSession(kv, sid)
        await deleteAppSession(kv, sid)
        if (user) {
          // Best-effort upstream revocation, bounded so a slow PDS can't
          // stall sign-out. revoke() deletes the stored tokens itself in a
          // finally; the del below is the backstop for the timeout path.
          // The timer must be cleared or the won race leaves the lambda's
          // event loop busy for the full 2s on every sign-out.
          let timer: ReturnType<typeof setTimeout> | undefined
          try {
            await Promise.race([
              getOAuthClient()
                .revoke(user.did)
                .catch((error) =>
                  console.warn('oauth session revoke failed', error),
                ),
              new Promise((resolve) => {
                timer = setTimeout(resolve, REVOKE_TIMEOUT_MS)
              }),
            ])
          } finally {
            clearTimeout(timer)
          }
          try {
            await createSessionStore(kv).del(user.did)
          } catch (error) {
            console.warn('oauth session cleanup failed', error)
          }
        }
      }
    } catch (error) {
      // Whatever happens to the session store, the browser cookie gets
      // cleared below so the user is signed out from their point of view.
      console.error('logout cleanup failed', error)
    }
    setResponseHeader(
      'Set-Cookie',
      clearSessionCookie({ secure: isSecureContext(getRequestUrl()) }),
    )
  },
)
