import type {
  NodeSavedSession,
  NodeSavedSessionStore,
  NodeSavedState,
  NodeSavedStateStore,
} from '@atproto/oauth-client-node'
import type { AuthKv } from '#/lib/auth/kv'

/** Structurally matches the SimpleStore contract the OAuth client expects. */
interface JsonStore<TValue> {
  get: (key: string) => Promise<TValue | undefined>
  set: (key: string, value: TValue) => Promise<void>
  del: (key: string) => Promise<void>
}

/** Pending authorization requests are short-lived by design. */
const STATE_TTL_SECONDS = 60 * 60

/**
 * Tokens refresh in place, so give sessions a long sliding window; a stale
 * entry just forces a fresh login.
 */
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 60

function createJsonStore<TValue extends NonNullable<unknown>>(
  kv: AuthKv,
  keyFor: (key: string) => string,
  ttlSeconds: number,
): JsonStore<TValue> {
  return {
    async get(key) {
      const raw = await kv.get(keyFor(key))
      if (raw === null) return undefined
      try {
        return JSON.parse(raw) as TValue
      } catch {
        // A corrupt entry must not 500 every request that touches it.
        await kv.del(keyFor(key))
        return undefined
      }
    },
    async set(key, value) {
      await kv.set(keyFor(key), JSON.stringify(value), ttlSeconds)
    },
    async del(key) {
      await kv.del(keyFor(key))
    },
  }
}

export function createStateStore(kv: AuthKv): NodeSavedStateStore {
  return createJsonStore<NodeSavedState>(
    kv,
    (key) => `auth:oauth:state:${key}`,
    STATE_TTL_SECONDS,
  )
}

export function createSessionStore(kv: AuthKv): NodeSavedSessionStore {
  return createJsonStore<NodeSavedSession>(
    kv,
    (did) => `auth:oauth:session:${did}`,
    SESSION_TTL_SECONDS,
  )
}
