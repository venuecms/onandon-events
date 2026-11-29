import { parseUrl } from '../config.ts'
import { cookieValue } from '../http/cookies.ts'
import { SESSION_COOKIE_NAME } from './cookie.ts'
import { isSecureContext } from './oauth.ts'

/** A `Request` satisfies it structurally; a test can pass an object literal. */
export interface AuthRequest {
  readonly url: string
  readonly headers: Pick<Headers, 'get'>
}

/** Singular: header helpers overwrite, so an array would invite silently dropping cookies. */
export interface WithCookie<TValue> {
  value: TValue
  setCookie?: string
}

export function sessionIdFrom(request: AuthRequest): string | undefined {
  return cookieValue(request.headers.get('cookie'), SESSION_COOKIE_NAME)
}

/** `x-forwarded-proto` wins: behind a TLS-terminating proxy the request itself is plain http. */
export function requestIsSecure(request: AuthRequest): boolean {
  const forwarded = request.headers.get('x-forwarded-proto')
  if (forwarded === 'https') return true
  // An unparseable url leaves the deployment's own scheme deciding.
  return isSecureContext(
    forwarded === 'http' ? undefined : parseUrl(request.url),
  )
}
