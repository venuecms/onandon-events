import '@tanstack/react-start/server-only'
import { NodeOAuthClient } from '@atproto/oauth-client-node'
import { buildClientMetadata } from '#/lib/auth/client-metadata'
import { getHandleResolver } from '#/lib/auth/handle-resolver'
import { InMemoryAuthKv } from '#/lib/auth/kv'
import type { AuthKv } from '#/lib/auth/kv'
import { oauthRequestLock } from '#/lib/auth/lock'
import { createSessionStore, createStateStore } from '#/lib/auth/oauth-stores'
import { getAuthRedisClient } from '#/lib/auth/redis'
import type { AuthRedisClient } from '#/lib/auth/redis'
import { appUrl } from '@atoll/core/config'

// Undefined origin means the loopback OAuth client, which is what a dev box
// with nothing configured gets.
export { appUrl }

export function isSecureDeployment(): boolean {
  const url = appUrl()
  return url !== undefined && url.startsWith('https:')
}

/**
 * Whether session cookies should carry `Secure`: true when the deployment
 * is configured as https or the current request arrived over https.
 */
export function isSecureContext(requestUrl?: URL): boolean {
  return isSecureDeployment() || requestUrl?.protocol === 'https:'
}

let memoryKv: InMemoryAuthKv | undefined
let warnedMemoryFallback = false

function redisKv(client: AuthRedisClient): AuthKv {
  return {
    get: (key) => client.get(key),
    set: async (key, value, ttlSeconds) => {
      await client.set(
        key,
        value,
        ttlSeconds !== undefined
          ? { expiration: { type: 'EX', value: ttlSeconds } }
          : undefined,
      )
    },
    del: async (key) => {
      await client.del(key)
    },
  }
}

async function resolveKv(): Promise<AuthKv> {
  const client = await getAuthRedisClient()
  if (!client) {
    // In-memory auth state cannot work across serverless instances: the
    // OAuth callback would land on an instance that never saw authorize()'s
    // state and every login would flakily dead-end. Fail loudly instead of
    // presenting a misconfiguration as an intermittent OAuth bug — callers
    // already degrade (pages render signed out, login surfaces an error).
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        'REDIS_URL is not configured: OAuth state and sessions cannot be stored in instance memory in production',
      )
    }
    if (!warnedMemoryFallback) {
      warnedMemoryFallback = true
      console.warn(
        'REDIS_URL is not set: auth sessions are in-memory and will not survive restarts',
      )
    }
    memoryKv ??= new InMemoryAuthKv()
    return memoryKv
  }
  return redisKv(client)
}

/**
 * Lazy facade so consumers (and the OAuth client's stores) never hold a
 * broken connection: each operation resolves the backing store anew, and
 * `getAuthRedisClient` memoizes only successful connections.
 */
const lazyKv: AuthKv = {
  get: async (key) => (await resolveKv()).get(key),
  set: async (key, value, ttlSeconds) =>
    (await resolveKv()).set(key, value, ttlSeconds),
  del: async (key) => (await resolveKv()).del(key),
}

export function getAuthKv(): AuthKv {
  return lazyKv
}

let oauthClient: NodeOAuthClient | undefined

export function getOAuthClient(): NodeOAuthClient {
  oauthClient ??= new NodeOAuthClient({
    clientMetadata: buildClientMetadata(appUrl()),
    responseMode: 'query',
    stateStore: createStateStore(lazyKv),
    sessionStore: createSessionStore(lazyKv),
    handleResolver: getHandleResolver(),
    requestLock: oauthRequestLock,
  })
  return oauthClient
}
