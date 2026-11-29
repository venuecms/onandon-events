import { getDb } from './db/client.ts'
import { getRedisClient } from './events/store.ts'
import { warmRedisClients } from './redis.ts'
import { detach } from './utils.ts'

/**
 * Starts the connections a cold instance pays for anyway, so their handshakes
 * overlap the first request instead of serializing inside its first reads.
 * Fire-and-forget: a backend that is down fails later reads the same way it
 * would have without the warmup.
 */
export function warmBackends(): void {
  warmRedisClients()
  detach(getRedisClient())
  detach(
    (async () => {
      const db = await getDb()
      await db?.query('select 1')
    })(),
  )
}
