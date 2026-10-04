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

export const LOGIN_ERROR_MESSAGES: Record<LoginErrorCode, string> = {
  'invalid-handle':
    'That does not look like a valid handle. Try handle.bsky.social.',
  'resolve-failed':
    'Could not resolve that handle. Check the spelling and try again.',
  // Deliberately not about the handle: this is our side of the flow
  // failing, and blaming the spelling sent people re-typing a correct
  // handle indefinitely (VEN-856).
  unavailable:
    'Sign-in is unavailable right now. This is not a problem with your handle — please try again in a moment.',
  // Reached their side of the flow and got no session out of it. That
  // covers a misconfigured identity (a stale `_atproto` record, a DID
  // document with no PDS) and a host that is merely down, and nothing here
  // can tell those apart — so this neither sends them back to the spelling
  // nor promises that waiting fixes it.
  'start-failed':
    'Could not start sign-in with your account host. If what you entered is correct, the problem is on your host’s side and may be temporary.',
  oauth: 'Sign-in was cancelled or failed. Please try again.',
}

export function isLoginErrorCode(value: string): value is LoginErrorCode {
  // hasOwn, not `in`: `?error=__proto__` otherwise passes this guard and
  // the lookup yields Object.prototype, which React refuses to render.
  return Object.hasOwn(LOGIN_ERROR_MESSAGES, value)
}
