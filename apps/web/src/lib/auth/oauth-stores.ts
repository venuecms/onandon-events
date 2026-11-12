import type {
  NodeSavedSession,
  NodeSavedSessionStore,
  NodeSavedState,
  NodeSavedStateStore,
} from '@atproto/oauth-client-node'
import { createJsonStore } from '#/lib/auth/kv'
import type { AuthKv } from '#/lib/auth/kv'
import { environmentKey } from '@atoll/core/redis'

/** Pending authorization requests are short-lived by design. */
const STATE_TTL_SECONDS = 60 * 60

/**
 * Tokens refresh in place, so give sessions a long sliding window; a stale
 * entry just forces a fresh login.
 */
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 60

export function createStateStore(kv: AuthKv): NodeSavedStateStore {
  return createJsonStore<NodeSavedState>(
    kv,
    (key) => environmentKey(`auth:oauth:state:${key}`),
    STATE_TTL_SECONDS,
  )
}

export function createSessionStore(kv: AuthKv): NodeSavedSessionStore {
  return createJsonStore<NodeSavedSession>(
    kv,
    (did) => environmentKey(`auth:oauth:session:${did}`),
    SESSION_TTL_SECONDS,
  )
}
