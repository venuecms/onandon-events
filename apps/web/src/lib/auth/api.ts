import { api } from '#/lib/api/client'
import type { RequestOptions } from '@onandon/events-api-client'
import type {
  LoginInput,
  SessionUser,
  StartLoginResult,
} from '@onandon/events-contracts'

export type { LoginErrorCode, StartLoginResult } from '#/lib/auth/login-errors'

/**
 * Kick off the atproto OAuth flow for a handle or DID. The answer is the
 * authorization URL the browser should navigate to, or why we could not mint
 * one.
 */
export function startAtprotoLogin(
  input: LoginInput,
): Promise<StartLoginResult> {
  return api().auth.login(input)
}

/**
 * Who the header should show. Deliberately the cheap read — one KV get on the
 * API side, no token refresh and no distributed lock, on a path every page
 * render takes.
 *
 * It can therefore lag a grant that has just died, but no longer *outlives*
 * one: the API deletes the app session as soon as it finds the grant gone and
 * clears the cookie on the way out, so the first gated feature to look
 * converges this to signed-out.
 *
 * An unreachable session store answers null rather than failing — that is the
 * API's contract for this endpoint — and a transport failure is caught by
 * sessionQuery, which the whole app renders behind.
 */
export function getCurrentUser(
  options?: RequestOptions,
): Promise<SessionUser | null> {
  return api().auth.viewer(options)
}

/**
 * Whether the viewer holds a *working* OAuth session, not just an app-session
 * cookie. The login page gates on this rather than getCurrentUser, and the
 * asymmetry is the point: the strict answer must guard the one page that can
 * repair a session, or a cookie whose grant has died would redirect the viewer
 * away from signing in again.
 */
export function hasActiveSession(options?: RequestOptions): Promise<boolean> {
  return api()
    .auth.session(options)
    .then(({ active }) => active)
}

export function logout(): Promise<void> {
  return api().auth.logout()
}
