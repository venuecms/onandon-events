import type { AtprotoSession } from '@onandon/events-core/atproto/session'
import type { SessionUser } from '@onandon/events-core/auth/app-session'

/**
 * The viewer readers are lazy and memoized; calling either marks the request as session-reading, which
 * `publicCache` refuses.
 */
export interface ApiVariables {
  requestId: string
  viewer: () => Promise<AtprotoSession | null>
  /** Rejects when the session store cannot answer, so readers tell an outage from signed out. Shares `viewer`'s lookup. */
  viewerOrThrow: () => Promise<AtprotoSession | null>
  /** Who the cookie says the viewer is, from one KV read and no grant. */
  viewerUser: () => Promise<SessionUser | null>
  sessionRead: () => boolean
  /** Throws off a route without `publicCache()`. */
  cachePublicly: () => void
}

export interface ApiEnv {
  Variables: ApiVariables
}
