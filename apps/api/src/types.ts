import type { AtprotoSession } from '@atoll/core/atproto/session'
import type { SessionUser } from '@atoll/core/auth/app-session'

/**
 * What every handler can read off `c.var`, and the only typed channel between
 * the middleware and a route.
 *
 * The two viewer readers are lazy and memoized: resolving a session costs a KV
 * read and, for `viewer`, an OAuth restore, which a public read must not pay.
 * Calling either marks the request as having read the session, which is what
 * `publicCache` refuses to put CDN headers on.
 */
export interface ApiVariables {
  requestId: string
  /** The viewer with a live atproto grant, or null when signed out. */
  viewer: () => Promise<AtprotoSession | null>
  /** Who the cookie says the viewer is, from one KV read and no grant. */
  viewerUser: () => Promise<SessionUser | null>
  sessionRead: () => boolean
  /**
   * Mark this answer worth holding at the CDN. Only `publicCache()` honours
   * it; off a route that does not carry that middleware this throws, because
   * a handler that believes it is caching and isn't would never find out.
   */
  cachePublicly: () => void
}

export interface ApiEnv {
  Variables: ApiVariables
}
