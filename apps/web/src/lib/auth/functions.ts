import { createServerFn } from '@tanstack/react-start'
import { loginInputInputSchema } from '@onandon/events-contracts'
import { getRequest } from '@tanstack/react-start/server'
import { startLogin } from '@onandon/events-core/auth/login'
import { logout as endSession } from '@onandon/events-core/auth/logout'
import { applySetCookie } from '#/lib/http/cookies'
import { getAppSessionUser, getSession } from '#/lib/auth/session'
import type { SessionUser, StartLoginResult } from '@onandon/events-contracts'

export type { LoginErrorCode, StartLoginResult } from '#/lib/auth/login-errors'

/**
 * Kick off the atproto OAuth flow for a handle or DID. Returns the
 * authorization URL the browser should navigate to.
 */
export const startAtprotoLogin = createServerFn({ method: 'POST' })
  .validator((input: unknown) => loginInputInputSchema.parse(input))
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
 * Whether the viewer holds a *working* OAuth session, not just an app-session
 * cookie. The login page gates on this rather than getCurrentUser, and the
 * asymmetry is the point: the strict answer must guard the one page that can
 * repair a session, or a cookie whose grant has died would redirect the
 * viewer away from signing in again.
 */
export const hasActiveSession = createServerFn({ method: 'GET' }).handler(
  async (): Promise<boolean> => (await getSession()) !== null,
)

export const logout = createServerFn({ method: 'POST' }).handler(
  async (): Promise<void> => {
    const { setCookie } = await endSession(getRequest())
    applySetCookie(setCookie)
  },
)
