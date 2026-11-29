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
 * A budget bounds time spent *waiting* on one attempt, not elapsed time, and
 * concurrent callers share a wait. So the several asks one request makes cost
 * it the budget rather than a multiple, while an ask arriving after the request
 * went off and did something else still has its own willingness to wait.
 */
export function failFastRedisClient(
  label: string,
  connectBudgetMs?: number,
): (budgetMs?: number) => Promise<FailFastRedisClient | null> {
  let clientPromise: Promise<FailFastRedisClient | null> | undefined
  let connecting = false
  let failedAt = 0
  let waitedMs = 0
  let capMs = 0
  let sharedWait: Promise<FailFastRedisClient | null> | undefined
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
      waitedMs = 0
      capMs = 0
      sharedWait = undefined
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
    if (sharedWait) return sharedWait
    capMs = Math.max(capMs, budgetMs)
    const grantMs = Math.min(budgetMs, capMs - waitedMs)
    if (grantMs <= 0) return Promise.resolve(null)
    const waitingSince = Date.now()
    const wait = withBudget(clientPromise, grantMs).finally(() => {
      waitedMs += Date.now() - waitingSince
      if (sharedWait === wait) sharedWait = undefined
    })
    sharedWait = wait
    return wait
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
