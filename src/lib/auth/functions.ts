import { createServerFn } from '@tanstack/react-start'
import {
  getCookie,
  getRequestUrl,
  setResponseHeader,
} from '@tanstack/react-start/server'
import { deleteAppSession, getAppSession } from '#/lib/auth/app-session'
import type { SessionUser } from '#/lib/auth/app-session'
import { clearSessionCookie, SESSION_COOKIE_NAME } from '#/lib/auth/cookie'
import { startLogin } from '#/lib/auth/login'
import type { StartLoginResult } from '#/lib/auth/login-errors'
import { sanitizeReturnTo } from '#/lib/auth/return-to'
import { getAuthKv, getOAuthClient, isSecureContext } from '#/lib/auth/oauth'
import { createSessionStore } from '#/lib/auth/oauth-stores'
import { getAppSessionUser, getSession } from '#/lib/auth/session'

export type { LoginErrorCode, StartLoginResult } from '#/lib/auth/login-errors'

/**
 * Kick off the atproto OAuth flow for a handle or DID. Returns the
 * authorization URL the browser should navigate to.
 */
export const startAtprotoLogin = createServerFn({ method: 'POST' })
  .validator((input: unknown): { handle: string; returnTo?: string } => {
    const record = input as { handle?: unknown; returnTo?: unknown } | null
    if (typeof record?.handle !== 'string') {
      throw new Error('expected { handle: string }')
    }
    // An unusable returnTo degrades to the default landing rather than
    // failing the sign-in over a value the user never typed.
    return {
      handle: record.handle,
      returnTo: sanitizeReturnTo(record.returnTo),
    }
  })
  .handler(async ({ data }): Promise<StartLoginResult> =>
    startLogin(data.handle, data.returnTo),
  )

/**
 * Who the header should show. Deliberately the cheap read — one KV get, no
 * token refresh and no distributed lock, on a path every page render takes.
 *
 * It can therefore lag a grant that has just died, but no longer *outlives*
 * one: `resolveSession` deletes the app session as soon as it finds the grant
 * gone, so the first gated feature to look converges this to signed-out. That
 * missing teardown, not the cheap read, is what left the account menu up for
 * the cookie's full month (VEN-856).
 */
export const getCurrentUser = createServerFn({ method: 'GET' }).handler(
  async (): Promise<SessionUser | null> => {
    try {
      return await getAppSessionUser()
    } catch (error) {
      // An unreachable session store must not take down every page render —
      // the visitor just appears signed out until it recovers.
      console.error('session lookup failed', error)
      return null
    }
  },
)

/**
 * Whether the request carries a session cookie at all — no KV read, no
 * token refresh. The landing redirect ('/' → /feed for signed-in viewers)
 * keys on this: it runs on the highest-traffic SSR path, where even one KV
 * round trip is too expensive for a decision that a dead grant only softens
 * (the viewer lands on For You's signed-out hero, which offers sign-in).
 */
export const hasSessionCookie = createServerFn({ method: 'GET' }).handler(
  // Truthiness, not presence: a just-cleared cookie can still arrive as
  // `atoll_sid=` (empty value), which is as signed-out as no cookie at all.
  async (): Promise<boolean> => Boolean(getCookie(SESSION_COOKIE_NAME)),
)

/**
 * Whether the viewer holds a *working* OAuth session, not just an app-session
 * cookie. The login page gates on this rather than getCurrentUser, and the
 * asymmetry is the point: the strict answer must guard the one page that can
 * repair a session, or a cookie whose grant has died would redirect the
 * viewer away from signing in again.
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
