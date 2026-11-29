import { createClient } from 'redis'
import { deployEnv, redisUrl } from './config.ts'

const CONNECT_TIMEOUT_MS = 5_000
const MAX_RECONNECT_ATTEMPTS = 3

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
 * `connectBudgetMs` bounds how long a caller waits for the handshake, and
 * answers `null` — "no redis for this call" — past it. It belongs here rather
 * than in a caller's own deadline because that deadline bounds a *command*: a
 * cold instance's first read would otherwise spend the whole of it on the
 * connect and read as a hard failure. The attempt outlives the budget, so the
 * next caller finds the connection ready instead of starting another.
 *
 * The budget belongs to the *attempt*, not to each call of this getter: a
 * request that asks several times over — the For You render asks six — would
 * otherwise wait the whole of it again at every one, turning an unreachable
 * redis into a multiple of the budget rather than the budget.
 *
 * Without a budget a caller waits on connectTimeout, which is what the callers
 * that have no degraded mode — sessions, the OAuth handshake — need.
 */
export function failFastRedisClient(
  label: string,
  connectBudgetMs?: number,
): () => Promise<FailFastRedisClient | null> {
  let clientPromise: Promise<FailFastRedisClient | null> | undefined
  let connecting = false
  let deadline = 0
  return () => {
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
      deadline = Date.now() + (connectBudgetMs ?? 0)
      const settle = () => {
        connecting = false
      }
      attempt.then(settle, settle)
      attempt.catch(() => {
        if (clientPromise === attempt) clientPromise = undefined
      })
    }
    // Only an attempt still in flight is budgeted. A settled one is answered
    // from as it is, so a connection that came up late is not thrown away by a
    // budget that has since run out.
    if (connectBudgetMs === undefined || !connecting) return clientPromise
    return withBudget(clientPromise, Math.max(0, deadline - Date.now()))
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
