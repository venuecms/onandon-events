import { vi } from 'vitest'
import { FakeRedis } from './fake-redis.ts'
import { MEMORY_SEAM_KEY, REDIS_SEAM_KEY } from '../events/store.ts'
import type * as StoreModule from '../events/store.ts'

// The store's module-reset dance, shared by every suite that re-imports
// store.ts against an injected redis seam (the social-log suites, which run
// both legs). The order is load-bearing — reset modules, clear the
// globalThis seams, stub the env, install the leg's client, THEN import —
// and it is exactly the kind of fragile sequence that drifts when
// hand-copied, so it lives here beside the db seam helpers (see ./pglite.ts).

export function clearServingSeams(): void {
  const g = globalThis as Record<string, unknown>
  delete g[MEMORY_SEAM_KEY]
  delete g[REDIS_SEAM_KEY]
}

// A fresh store module wired to the requested leg of the redis-backed state
// (the social activity log and its refs): 'redis' installs a FakeRedis behind
// REDIS_URL, 'memory' clears REDIS_URL so the in-process twin answers. Events
// are unaffected — they serve from Postgres either way (see usePgStore).
//
// `env` is applied BEFORE the import, which is the only place it can be: the
// store module and db/client.ts read REDIS_URL and DATABASE_URL at module
// scope, so a stub set after this resolves is a no-op the test cannot see.
// REDIS_URL is stubbed unconditionally in both branches rather than by
// clearing every stub, so a horizon or seed stub the surrounding fixture set
// survives this call.
export async function freshStore(
  leg: 'memory' | 'redis',
  env: Record<string, string> = {},
): Promise<typeof StoreModule> {
  vi.resetModules()
  clearServingSeams()
  if (leg === 'redis') {
    vi.stubEnv('REDIS_URL', 'redis://fake')
    const g = globalThis as Record<string, unknown>
    g[REDIS_SEAM_KEY] = Promise.resolve(new FakeRedis())
  } else {
    vi.stubEnv('REDIS_URL', '')
  }
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value)
  return import('../events/store.ts')
}
