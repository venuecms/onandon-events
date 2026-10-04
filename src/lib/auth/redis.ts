import '@tanstack/react-start/server-only'
import { createClient } from 'redis'

// Auth keeps its own connection instead of sharing the event store's: the
// store's client tolerates long offline queues during ingest, while auth
// reads sit on the request path and must fail fast when redis is down.

const CONNECT_TIMEOUT_MS = 5_000
const MAX_RECONNECT_ATTEMPTS = 3

async function connectRedis(url: string) {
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
  client.on('error', (error) => console.error('auth redis client error', error))
  await client.connect()
  return client
}

export type AuthRedisClient = Awaited<ReturnType<typeof connectRedis>>

let clientPromise: Promise<AuthRedisClient | null> | undefined

/**
 * Shared node-redis client for the auth KV and the OAuth refresh lock.
 * Resolves to `null` when REDIS_URL is not configured. Neither a failed
 * connect nor a dead connection is memoized: the next caller gets a fresh
 * connection attempt instead of a stale error or a closed client.
 */
export function getAuthRedisClient(): Promise<AuthRedisClient | null> {
  if (!clientPromise) {
    const attempt = (async () => {
      const url = process.env.REDIS_URL
      if (!url) return null
      const client = await connectRedis(url)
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
