import { vi } from 'vitest'
import { FakeRedis } from './fake-redis'
import { MEMORY_SEAM_KEY, REDIS_SEAM_KEY } from '#/lib/events/store'
import type * as StoreModule from '#/lib/events/store'

// The store's module-reset dance, shared by every suite that re-imports
// store.ts against injected seams (the dual-write and serving-switch
// suites). The order is load-bearing — reset modules, clear the globalThis
// seams, stub the env, install the leg's client, THEN import — and it is
// exactly the kind of fragile sequence that drifts when hand-copied, so it
// lives here beside the db seam helpers (see ./pglite.ts).

export function clearServingSeams(): void {
  const g = globalThis as Record<string, unknown>
  delete g[MEMORY_SEAM_KEY]
  delete g[REDIS_SEAM_KEY]
}

// The FakeRedis a freshStore('redis') installed, for suites that also read
// the keyspace directly (the parity gate). Owns the knowledge that the seam
// slot holds a promise of the client — callers re-deriving that with casts
// would break silently if this module ever changes what it stores.
export function seamRedis(): Promise<FakeRedis> {
  const g = globalThis as Record<string, unknown>
  return g[REDIS_SEAM_KEY] as Promise<FakeRedis>
}

// A fresh store module wired to the requested serving leg: 'redis' installs
// a FakeRedis behind REDIS_URL, 'memory' clears REDIS_URL so the in-memory
// dev store answers. Env stubs are reset first so one test's leg cannot
// leak into the next; re-stub per-describe env in a beforeEach that runs
// after this.
export async function freshStore(
  leg: 'memory' | 'redis',
): Promise<typeof StoreModule> {
  vi.resetModules()
  vi.unstubAllEnvs()
  clearServingSeams()
  if (leg === 'redis') {
    vi.stubEnv('REDIS_URL', 'redis://fake')
    const g = globalThis as Record<string, unknown>
    g[REDIS_SEAM_KEY] = Promise.resolve(new FakeRedis())
  } else {
    vi.stubEnv('REDIS_URL', '')
  }
  return import('#/lib/events/store')
}
