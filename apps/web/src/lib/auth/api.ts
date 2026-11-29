import { api } from '#/lib/api/client'
import type { RequestOptions } from '@onandon/events-api-client'
import type {
  LoginInput,
  SessionUser,
  StartLoginResult,
} from '@onandon/events-contracts'

export type { LoginErrorCode, StartLoginResult } from '#/lib/auth/login-errors'

/** Resolves to the authorization URL to navigate to, or why one could not be minted. */
export function startAtprotoLogin(
  input: LoginInput,
): Promise<StartLoginResult> {
  return api().auth.login(input)
}

/**
 * The cheap read (no token refresh) for every page render. It can lag a grant
 * that just died; the first gated feature to check converges it to signed-out.
 */
export function getCurrentUser(
  options?: RequestOptions,
): Promise<SessionUser | null> {
  return api().auth.viewer(options)
}

/**
 * Whether the viewer holds a working OAuth session, not just a cookie. The
 * login page must gate on this, or a dead grant would redirect away from re-login.
 */
export function hasActiveSession(options?: RequestOptions): Promise<boolean> {
  return api()
    .auth.session(options)
    .then(({ active }) => active)
}

export function logout(): Promise<void> {
  return api().auth.logout()
}
