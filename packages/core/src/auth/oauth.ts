import { NodeOAuthClient } from '@atproto/oauth-client-node'
import { buildClientMetadata } from './client-metadata.ts'
import { getHandleResolver } from './handle-resolver.ts'
import { InMemoryAuthKv } from './kv.ts'
import type { AuthKv } from './kv.ts'
import { oauthRequestLock } from './lock.ts'
import {
  createOAuthCaches,
  createSessionStore,
  createStateStore,
} from './oauth-stores.ts'
import { getAuthRedisClient } from './redis.ts'
import type { AuthRedisClient } from './redis.ts'
import { appUrl, isProductionBuild, oauthClientOrigin } from '../config.ts'

// Undefined means the loopback OAuth client.
export { appUrl }

export function isSecureDeployment(): boolean {
  const url = appUrl()
  return url !== undefined && url.startsWith('https:')
}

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
    // In-memory state can't span serverless instances: callbacks would
    // dead-end intermittently. Fail loudly instead.
    if (isProductionBuild()) {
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

/** Resolves the store per operation, so nothing holds a broken connection. */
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
    clientMetadata: buildClientMetadata(oauthClientOrigin()),
    responseMode: 'query',
    stateStore: createStateStore(lazyKv),
    sessionStore: createSessionStore(lazyKv),
    ...createOAuthCaches(lazyKv),
    handleResolver: getHandleResolver(),
    requestLock: oauthRequestLock,
  })
  return oauthClient
}
