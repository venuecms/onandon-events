import type {
  NodeSavedSession,
  NodeSavedSessionStore,
  NodeSavedState,
  NodeSavedStateStore,
} from '@atproto/oauth-client-node'
import { createJsonStore } from './kv.ts'
import type { AuthKv } from './kv.ts'
import { environmentKey } from '../redis.ts'

const STATE_TTL_SECONDS = 60 * 60

/** Sliding: tokens refresh in place, and a stale entry only forces a fresh login. */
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
