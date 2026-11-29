import type {
  NodeOAuthClientOptions,
  NodeSavedSession,
  NodeSavedSessionStore,
  NodeSavedState,
  NodeSavedStateStore,
} from '@atproto/oauth-client-node'
import { createJsonStore } from './kv.ts'
import type { AuthKv, JsonStore } from './kv.ts'
import { environmentKey } from '../redis.ts'
import { detach, withTimeout } from '../utils.ts'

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

// Without these the client falls back to per-instance memory, and a fresh
// serverless instance refetches DID documents and both metadata documents over
// HTTP before any session can be restored.

/** Matches the lifetime the library's own in-memory DID cache uses. */
const DID_TTL_SECONDS = 60 * 60

// Short, because there is no invalidation: a rotated token_endpoint served
// stale fails refreshes fleet-wide, and a failed refresh deletes the session.
const METADATA_TTL_SECONDS = 5 * 60

/** Stale nonces cost one retried request; servers rotate them on their own. */
const DPOP_NONCE_TTL_SECONDS = 10 * 60

// No handleCache: the client would wrap the login resolver in another cache
// and persist failed (`null`) resolutions here, where every instance shares
// them — see handle-resolver.ts on why a cached null breaks sign-in.
export type OAuthClientCaches = Required<
  Pick<
    NodeOAuthClientOptions,
    | 'didCache'
    | 'authorizationServerMetadataCache'
    | 'protectedResourceMetadataCache'
    | 'dpopNonceCache'
  >
>

// A restore awaits these caches serially, so a slow redis must become a miss
// quickly, and a failure must degrade to today's uncached fetch — never fail
// the restore.
const CACHE_TIMEOUT_MS = 250

function jsonCache<TValue>(
  kv: AuthKv,
  name: string,
  ttlSeconds: number,
): JsonStore<TValue> {
  const store = createJsonStore<TValue>(
    kv,
    (key) => environmentKey(`auth:oauth:cache:${name}:${key}`),
    ttlSeconds,
  )
  return {
    async get(key) {
      try {
        return await withTimeout(store.get(key), CACHE_TIMEOUT_MS, name)
      } catch (error) {
        console.error(`[oauth-cache] ${name} read failed`, error)
        return undefined
      }
    },
    async set(key, value) {
      try {
        await withTimeout(store.set(key, value), CACHE_TIMEOUT_MS, name)
      } catch (error) {
        console.error(`[oauth-cache] ${name} write failed`, error)
      }
    },
    async del(key) {
      try {
        await withTimeout(store.del(key), CACHE_TIMEOUT_MS, name)
      } catch (error) {
        console.error(`[oauth-cache] ${name} drop failed`, error)
      }
    },
  }
}

// The nonce is read before every DPoP request, so a redis round trip per read
// would tax the very calls these caches exist to speed up. Memory answers an
// instance's own reads; the store carries the nonce to the next cold instance.
const NONCE_MEMORY_TTL_MS = 60 * 1000
const NONCE_MEMORY_MAX_ENTRIES = 256

function memoryFirst(store: JsonStore<string>): JsonStore<string> {
  const memory = new Map<string, { value: string; expiresAtMs: number }>()
  const remembered = (key: string): string | undefined => {
    const hit = memory.get(key)
    if (!hit) return undefined
    if (hit.expiresAtMs <= Date.now()) {
      memory.delete(key)
      return undefined
    }
    return hit.value
  }
  const remember = (key: string, value: string): void => {
    if (memory.size >= NONCE_MEMORY_MAX_ENTRIES) memory.clear()
    memory.set(key, { value, expiresAtMs: Date.now() + NONCE_MEMORY_TTL_MS })
  }
  return {
    async get(key) {
      const hit = remembered(key)
      if (hit !== undefined) return hit
      const stored = await store.get(key)
      if (stored !== undefined) remember(key, stored)
      return stored
    },
    async set(key, value) {
      remember(key, value)
      // Memory already satisfies this request; the store write only carries
      // the nonce to the next cold instance. A lost write costs one retry.
      detach(store.set(key, value))
    },
    async del(key) {
      memory.delete(key)
      await store.del(key)
    },
  }
}

export function createOAuthCaches(kv: AuthKv): OAuthClientCaches {
  return {
    didCache: jsonCache(kv, 'did', DID_TTL_SECONDS),
    authorizationServerMetadataCache: jsonCache(
      kv,
      'as-metadata',
      METADATA_TTL_SECONDS,
    ),
    protectedResourceMetadataCache: jsonCache(
      kv,
      'pr-metadata',
      METADATA_TTL_SECONDS,
    ),
    dpopNonceCache: memoryFirst(
      jsonCache(kv, 'dpop-nonce', DPOP_NONCE_TTL_SECONDS),
    ),
  }
}
