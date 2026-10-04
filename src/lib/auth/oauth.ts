import '@tanstack/react-start/server-only'
import { NodeOAuthClient } from '@atproto/oauth-client-node'
import { buildClientMetadata } from '#/lib/auth/client-metadata'
import { DEFAULT_APPVIEW } from '#/lib/events/backfill'
import { InMemoryAuthKv } from '#/lib/auth/kv'
import type { AuthKv } from '#/lib/auth/kv'
import { oauthRequestLock } from '#/lib/auth/lock'
import { createSessionStore, createStateStore } from '#/lib/auth/oauth-stores'
import { getAuthRedisClient } from '#/lib/auth/redis'
import type { AuthRedisClient } from '#/lib/auth/redis'

let warnedBadAppUrl = false

/** Public origin of the deployment; loopback OAuth client when unset. */
export function appUrl(): string | undefined {
  if (process.env.APP_URL) {
    // Tolerate a scheme-less value (VERCEL_* vars are scheme-less, which
    // invites the same mistake in APP_URL). Loopback hosts get http, not
    // https — guessing https for APP_URL=localhost:3000 would mark the
    // deployment "secure", emit Secure cookies over http, and break every
    // dev login silently.
    const raw = process.env.APP_URL
    const withScheme = raw.includes('://')
      ? raw
      : /^(localhost|127\.)/.test(raw)
        ? `http://${raw}`
        : `https://${raw}`
    // A malformed APP_URL must degrade to the loopback client, not throw
    // from buildClientMetadata on every request that touches the client.
    if (!URL.canParse(withScheme)) {
      if (!warnedBadAppUrl) {
        warnedBadAppUrl = true
        console.error(`APP_URL is not a valid URL, ignoring it: ${raw}`)
      }
      return undefined
    }
    return withScheme
  }
  // Production uses the stable alias; previews use their own deployment
  // URL so OAuth redirects stay on the preview origin.
  if (
    process.env.VERCEL_ENV === 'production' &&
    process.env.VERCEL_PROJECT_PRODUCTION_URL
  ) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  }
  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`
  }
  return undefined
}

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
    // Shared appview constant so ATPROTO_APPVIEW_URL reroutes login handle
    // resolution together with backfill and venue profile lookups.
    handleResolver: DEFAULT_APPVIEW,
    requestLock: oauthRequestLock,
  })
  return oauthClient
}
