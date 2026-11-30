import { createClient } from 'redis'
import { deployEnv, redisUrl } from './config.ts'

const CONNECT_TIMEOUT_MS = 5_000
const MAX_RECONNECT_ATTEMPTS = 3

/** Production keys stay bare so sessions and the activity log survive; others are prefixed. */
export function environmentKey(key: string): string {
  const environment = deployEnv()
  return environment === 'production' ? key : `${environment}:${key}`
}

async function connectRedis(url: string, label: string) {
  const client = createClient({
    url,
    // Otherwise commands issued while disconnected queue forever.
    disableOfflineQueue: true,
    socket: {
      connectTimeout: CONNECT_TIMEOUT_MS,
      // The default retries forever, leaving promises that never settle.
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

const registeredGetters = new Map<
  string,
  () => Promise<FailFastRedisClient | null>
>()

/**
 * Starts the named clients' connections, so a cold instance pays the TLS
 * handshakes alongside its first request instead of inside its first reads.
 * By name, not "everything registered": each connection counts against the
 * provider's client cap on every instance, warmed or not used.
 */
export function warmRedisClients(labels: readonly string[]): number {
  let kicked = 0
  for (const label of labels) {
    const getter = registeredGetters.get(label)
    if (!getter) continue
    getter().catch(() => undefined)
    kicked += 1
  }
  return kicked
}

/** Neither a failed connect nor a dead connection is memoized. */
export function failFastRedisClient(
  label: string,
): () => Promise<FailFastRedisClient | null> {
  let clientPromise: Promise<FailFastRedisClient | null> | undefined
  const getter = () => {
    if (!clientPromise) {
      const attempt = (async () => {
        const url = redisUrl()
        if (!url) return null
        const client = await connectRedis(url, label)
        // 'end' fires when the client stops reconnecting for good.
        client.on('end', () => {
          if (clientPromise === attempt) clientPromise = undefined
        })
        return client
      })()
      clientPromise = attempt
      attempt.then(
        (client) => {
          // "No url yet" is not an answer to keep: the next call re-reads env.
          if (client === null && clientPromise === attempt)
            clientPromise = undefined
        },
        () => {
          if (clientPromise === attempt) clientPromise = undefined
        },
      )
    }
    return clientPromise
  }
  registeredGetters.set(label, getter)
  return getter
}
