import { createClient } from 'redis'
import { deployEnv, redisUrl } from './config.ts'

const CONNECT_TIMEOUT_MS = 5_000
const MAX_RECONNECT_ATTEMPTS = 3

// How long a budgeted getter answers "no redis" after a failed connect without
// attempting another. A refused connect is deliberately not memoized, so
// without this a request that asks several times over starts an attempt, and
// pays a budget, at every one. Long enough to cover a request, short enough
// that the next one picks up a recovered redis.
const CONNECT_FAILURE_COOLDOWN_MS = 2_000

/**
 * Keeps one environment's keys from reaching another's when they share a redis
 * URL. Production keeps its bare keys, so sessions and the activity log, which
 * live only in redis, survive; everything else is namespaced by its environment.
 */
export function environmentKey(key: string): string {
  const environment = deployEnv()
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
 *
 * `connectBudgetMs` bounds the wait for the handshake, answering `null` past
 * it; a caller may pass its own for an operation worth more or less waiting
 * than the rest. With no budget the caller waits on connectTimeout, which is
 * what the callers with no degraded mode — sessions, the OAuth handshake —
 * need.
 *
 * **Take the client before starting any deadline of your own.** A deadline that
 * spans this call covers the handshake, which is how a cold instance comes to
 * read its first command as a hard failure.
 *
 * Each call waits at most its own budget, and no more than one connection is
 * ever in flight. A caller arriving to find the attempt already older than its
 * own budget does not wait at all: a connect that hangs rather than refusing —
 * as a black-holed host does, for connectTimeout and every retry — would
 * otherwise be waited out again by every operation of every request. The bound
 * is the attempt's age against *this* caller's patience, never another's, so a
 * write stays as patient as it was asked to be no matter what the cheap read
 * before it did.
 */
export function failFastRedisClient(
  label: string,
  connectBudgetMs?: number,
): (budgetMs?: number) => Promise<FailFastRedisClient | null> {
  let clientPromise: Promise<FailFastRedisClient | null> | undefined
  let connecting = false
  let failedAt = 0
  let attemptStartedAt = 0
  return (budgetMs = connectBudgetMs) => {
    if (
      budgetMs !== undefined &&
      !clientPromise &&
      Date.now() - failedAt < CONNECT_FAILURE_COOLDOWN_MS
    ) {
      return Promise.resolve(null)
    }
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
      connecting = true
      attemptStartedAt = Date.now()
      attempt.then(
        () => {
          connecting = false
        },
        () => {
          connecting = false
          failedAt = Date.now()
        },
      )
      attempt.catch(() => {
        if (clientPromise === attempt) clientPromise = undefined
      })
    }
    // A settled attempt is answered from as it is, so a connection that came up
    // late is not thrown away by a budget that has since run out.
    if (budgetMs === undefined || !connecting) return clientPromise
    const pendingMs = Date.now() - attemptStartedAt
    if (pendingMs >= budgetMs) {
      // Past connectTimeout the connect is not merely cold, it is wrong — a
      // host accepting TCP and never finishing the handshake, which neither
      // the cooldown nor the client's own 'error' listener ever reports. Said
      // here and not for an ordinary overrun, which is every cold start.
      if (pendingMs > CONNECT_TIMEOUT_MS) {
        console.error(`${label} redis connect still pending`, pendingMs)
      }
      return Promise.resolve(null)
    }
    return withBudget(clientPromise, budgetMs)
  }
}

// Resolves `null` rather than rejecting, so a connect still in progress reaches
// the caller as the no-redis case it already handles.
async function withBudget(
  clientPromise: Promise<FailFastRedisClient | null>,
  remainingMs: number,
): Promise<FailFastRedisClient | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const expiry = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), remainingMs)
  })
  try {
    return await Promise.race([clientPromise, expiry])
  } finally {
    clearTimeout(timer)
  }
}
