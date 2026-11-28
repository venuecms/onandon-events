import { parseUrl } from '../config.ts'
import { cookieValue } from '../http/cookies.ts'
import { SESSION_COOKIE_NAME } from './cookie.ts'
import { isSecureContext } from './oauth.ts'

// How auth reaches the request. Nothing in this package calls a framework's
// ambient request helper: the caller hands the request in and applies the
// `Set-Cookie` that comes back, so the same functions drive apps/web's
// TanStack server fns and the Hono service of VEN-1111.

/**
 * The slice of a request auth reads. A `Request` satisfies it structurally, so
 * every adapter passes one straight through and a test writes an object
 * literal.
 */
export interface AuthRequest {
  readonly url: string
  readonly headers: Pick<Headers, 'get'>
}

/**
 * A result together with the `Set-Cookie` the caller must put on the response.
 *
 * Singular, because no auth operation emits two and a framework's
 * header-setting helper overwrites rather than appends — an array would invite
 * an adapter that silently drops all but the last.
 */
export interface WithCookie<TValue> {
  value: TValue
  setCookie?: string
}

/** The app-session id carried by the browser cookie, if any. */
export function sessionIdFrom(request: AuthRequest): string | undefined {
  return cookieValue(request.headers.get('cookie'), SESSION_COOKIE_NAME)
}

/**
 * Whether a cookie written for this request should carry `Secure`.
 *
 * `x-forwarded-proto` wins over the url's own scheme, which is what the
 * framework helper this replaced did and is the only reading that works behind
 * a proxy that terminates TLS: the request reaching the app is plain http, and
 * trusting that alone would ship the session cookie unmarked on any deployment
 * `appUrl()` does not already know to be https.
 */
export function requestIsSecure(request: AuthRequest): boolean {
  const forwarded = request.headers.get('x-forwarded-proto')
  if (forwarded === 'https') return true
  // A request whose url does not parse is not one a cookie can be scoped to
  // over https on its own evidence; the deployment's own scheme still decides.
  return isSecureContext(
    forwarded === 'http' ? undefined : parseUrl(request.url),
  )
}
