import '@tanstack/react-start/server-only'
import { createClient } from 'redis'

const CONNECT_TIMEOUT_MS = 5_000
const MAX_RECONNECT_ATTEMPTS = 3

/**
 * Keeps one environment's keys from reaching another's when they share a redis
 * URL. Production keeps its bare keys, so sessions and the activity log, which
 * live only in redis, survive; everything else is namespaced by its environment.
 */
export function environmentKey(key: string): string {
  const environment = process.env.VERCEL_ENV ?? 'development'
  return environment === 'production' ? key : `${environment}:${key}`
}

async function connectRedis(url: string, label: string) {
  const client = createClient({
    url,
    // Without this, commands issued while disconnected queue forever
    // instead of failing, hanging every caller.
    disableOfflineQueue: true,
    socket: {
      connectTimeout: CONNECT_TIMEOUT_MS,
      // The default strategy retries refused connections forever, which
      // turns a down Redis into connect()/command promises that never
      // settle. Give up quickly and surface an error instead.
      reconnectStrategy: (retries) =>
        retries >= MAX_RECONNECT_ATTEMPTS
          ? new Error('redis unreachable')
          : Math.min(200 * 2 ** retries, 1_000),
    },
  })
  // node-redis emits 'error' events; without a listener they crash the process.
  client.on('error', (error) =>
    console.error(`${label} redis client error`, error),
  )
  await client.connect()
  return client
}

export type FailFastRedisClient = Awaited<ReturnType<typeof connectRedis>>

/**
 * A getter for one lazily connected client, for reads on the request path.
 * Resolves to `null` when REDIS_URL is not configured. Neither a failed
 * connect nor a dead connection is memoized: the next caller gets a fresh
 * connection attempt instead of a stale error or a closed client.
 */
export function failFastRedisClient(
  label: string,
): () => Promise<FailFastRedisClient | null> {
  let clientPromise: Promise<FailFastRedisClient | null> | undefined
  return () => {
    if (!clientPromise) {
      const attempt = (async () => {
        const url = process.env.REDIS_URL
        if (!url) return null
        const client = await connectRedis(url, label)
        // 'end' fires when the client stops reconnecting for good.
        client.on('end', () => {
          if (clientPromise === attempt) clientPromise = undefined
        })
        return client
      })()
      clientPromise = attempt
      attempt.catch(() => {
        if (clientPromise === attempt) clientPromise = undefined
      })
    }
    return clientPromise
  }
}
