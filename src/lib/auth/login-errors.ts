import type { PlainMessageKey } from '#/lib/i18n/messages'

/**
 * Error codes shared between the login server fn, the callback redirect, and
 * the login UI. Kept out of the server fn module so the route can import
 * them without pulling the OAuth client into the client graph.
 *
 * `resolve-failed` means the handle itself did not resolve — the only case
 * where telling the user to check their spelling is honest. `unavailable`
 * covers everything on our side of the flow (identity resolution down, the
 * authorization server rejecting our client, the session store unreachable)
 * and is only used for failures before the user's account is ever reached.
 * `start-failed` is the opposite end: the account exists (or the app cannot
 * tell, as with a DID) but will not start a session, so promising that
 * waiting or re-typing will help would be false.
 */
export type LoginErrorCode =
  'invalid-handle' | 'resolve-failed' | 'unavailable' | 'start-failed' | 'oauth'

export type StartLoginResult =
  | { ok: true; url: string }
  | { ok: false; error: Exclude<LoginErrorCode, 'oauth'> }

/**
 * Each failure's catalog key, not its words (VEN-1096).
 *
 * The codes travel between the server fn, the `?error=` redirect and the form,
 * so the *code* is the wire format and this is only how the form finds the
 * sentence for it — which is why the copy could move to the catalog without
 * touching anything that produces a code.
 *
 * The wording behind each key is still chosen with care, and the reasons live
 * with the copy in messages/en.ts: `unavailable` is deliberately not about the
 * handle (blaming the spelling sent people re-typing a correct handle
 * indefinitely, VEN-856), and `start-failed` neither sends them back to the
 * spelling nor promises that waiting fixes it, because nothing here can tell a
 * misconfigured identity from a host that is merely down.
 */
export const LOGIN_ERROR_KEYS: Record<LoginErrorCode, PlainMessageKey> = {
  'invalid-handle': 'login.error.invalidHandle',
  'resolve-failed': 'login.error.unresolvedHandle',
  unavailable: 'login.error.unavailable',
  'start-failed': 'login.error.hostFailed',
  oauth: 'login.error.cancelled',
}

export function isLoginErrorCode(value: string): value is LoginErrorCode {
  // hasOwn, not `in`: `?error=__proto__` otherwise passes this guard and
  // the lookup yields Object.prototype, which React refuses to render.
  return Object.hasOwn(LOGIN_ERROR_KEYS, value)
}
