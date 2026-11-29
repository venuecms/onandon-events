import type {
  NodeOAuthClientOptions,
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

// Without these the client falls back to per-instance memory, and a fresh
// serverless instance refetches DID documents and both metadata documents over
// HTTP before any session can be restored.

const METADATA_TTL_SECONDS = 60 * 60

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

type JsonCache<TValue> = {
  get: (key: string) => Promise<TValue | undefined>
  set: (key: string, value: TValue) => Promise<void>
  del: (key: string) => Promise<void>
}

// Unlike createJsonStore, failures are misses: a cache outage must degrade to
// today's uncached fetch, never fail the restore.
function jsonCache<TValue>(
  kv: AuthKv,
  name: string,
  ttlSeconds: number,
): JsonCache<TValue> {
  const keyFor = (key: string) =>
    environmentKey(`auth:oauth:cache:${name}:${key}`)
  return {
    async get(key) {
      try {
        const raw = await kv.get(keyFor(key))
        if (raw === null) return undefined
        return JSON.parse(raw) as TValue
      } catch (error) {
        console.error(`[oauth-cache] ${name} read failed`, error)
        return undefined
      }
    },
    async set(key, value) {
      try {
        await kv.set(keyFor(key), JSON.stringify(value), ttlSeconds)
      } catch (error) {
        console.error(`[oauth-cache] ${name} write failed`, error)
      }
    },
    async del(key) {
      try {
        await kv.del(keyFor(key))
      } catch (error) {
        console.error(`[oauth-cache] ${name} drop failed`, error)
      }
    },
  }
}

export function createOAuthCaches(kv: AuthKv): OAuthClientCaches {
  return {
    didCache: jsonCache(kv, 'did', METADATA_TTL_SECONDS),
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
    dpopNonceCache: jsonCache(kv, 'dpop-nonce', DPOP_NONCE_TTL_SECONDS),
  }
}
