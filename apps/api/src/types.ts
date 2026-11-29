import type { AtprotoSession } from '@onandon/events-core/atproto/session'
import type { SessionUser } from '@onandon/events-core/auth/app-session'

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
  /**
   * The same read, rejecting when the session store could not answer.
   *
   * What the core readers take, because several of them tell a signed-out
   * viewer apart from an unreadable one in their payload: `/v1/saved` answers
   * `degraded` for the second and an empty signed-out list for the first, and
   * handing them the lenient reader would report an outage as "you aren't
   * signed in". Shares `viewer`'s one lookup.
   */
  viewerOrThrow: () => Promise<AtprotoSession | null>
  /** Who the cookie says the viewer is, from one KV read and no grant. */
  viewerUser: () => Promise<SessionUser | null>
  sessionRead: () => boolean
  /**
   * Whether this request presented the deployment's own `SERVICE_TOKEN`, which
   * identifies the front end's server render. It authorizes nothing — see
   * middleware/service-token.ts — and no route may read it as if it did.
   */
  serviceHop: boolean
  /**
   * The caller's address as the proxy in front reports it, or as a service hop
   * forwarded it. Undefined when nothing reports one, which is what the rate
   * limiter reads as "unattributable" rather than lumping those callers
   * together.
   */
  clientAddress: string | undefined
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
