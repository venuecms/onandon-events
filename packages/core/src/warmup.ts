import { getDb } from './db/client.ts'
import { getRedisClient } from './events/store.ts'
import { warmRedisClients } from './redis.ts'
import { detach } from './utils.ts'

// What a signed-in page render actually touches; health and geocode connect
// on first use instead of taxing every instance's share of the client cap.
const HOT_CLIENTS = ['cache', 'viewer-lists', 'auth', 'follows'] as const

/**
 * Starts the connections a cold instance pays for anyway, so their handshakes
 * overlap the first request instead of serializing inside its first reads.
 */
export function warmBackends(): void {
  warmRedisClients(HOT_CLIENTS)
  detach(getRedisClient())
  detach(
    (async () => {
      const db = await getDb()
      await db?.query('select 1')
    })(),
  )
}
