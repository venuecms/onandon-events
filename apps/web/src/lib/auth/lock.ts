import '@tanstack/react-start/server-only'
import { randomBytes } from 'node:crypto'
import { requestLocalLock } from '@atproto/oauth-client-node'
import type { RuntimeLock } from '@atproto/oauth-client-node'
import { getAuthRedisClient } from '#/lib/auth/redis'
import { environmentKey } from '@atoll/core/redis'

const LOCK_TTL_MS = 30_000
const ACQUIRE_TIMEOUT_MS = 10_000
const RETRY_DELAY_MS = 150

const RELEASE_SCRIPT =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0"

interface LockClient {
  set: (
    key: string,
    value: string,
    options: {
      condition: 'NX'
      expiration: { type: 'PX'; value: number }
    },
  ) => Promise<unknown>
  eval: (
    script: string,
    options: { keys: string[]; arguments: string[] },
  ) => Promise<unknown>
}

/**
 * Redis-backed mutex for OAuth token refreshes. `requestLocalLock` only
 * serializes within one process, which is not enough on serverless where
 * concurrent refreshes on different instances would race over the rotating
 * refresh token. If the lock cannot be acquired before the timeout the
 * callback runs anyway — availability over strict exclusion.
 */
export function createDistributedLock(
  getClient: () => Promise<LockClient | null>,
  now: () => number = () => Date.now(),
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms)),
): RuntimeLock {
  return async (name, fn) =>
    // Keep the local lock too, so same-process callers don't poll redis
    // against each other.
    requestLocalLock(name, async () => {
      const client = await getClient().catch(() => null)
      if (!client) return fn()

      const key = environmentKey(`auth:lock:${name}`)
      const token = randomBytes(16).toString('hex')
      const deadline = now() + ACQUIRE_TIMEOUT_MS
      let acquired = false
      let delay = RETRY_DELAY_MS
      while (!acquired && now() < deadline) {
        let result: unknown
        try {
          result = await client.set(key, token, {
            condition: 'NX',
            expiration: { type: 'PX', value: LOCK_TTL_MS },
          })
        } catch {
          // Redis died mid-acquire (disableOfflineQueue rejects queued
          // commands immediately). Same policy as a failed connect:
          // availability over strict exclusion — run without the lock
          // rather than failing the token refresh.
          break
        }
        acquired = result !== null
        if (!acquired) {
          // Back off so N contending waiters don't hammer redis every
          // 150ms for the full acquire window.
          await sleep(delay)
          delay = Math.min(delay * 2, 1_000)
        }
      }

      try {
        return await fn()
      } finally {
        if (acquired) {
          await client
            .eval(RELEASE_SCRIPT, { keys: [key], arguments: [token] })
            .catch(() => undefined)
        }
      }
    })
}

export const oauthRequestLock: RuntimeLock =
  createDistributedLock(getAuthRedisClient)
