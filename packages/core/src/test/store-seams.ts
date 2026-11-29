import { vi } from 'vitest'
import { FakeRedis } from './fake-redis.ts'
import { MEMORY_SEAM_KEY, REDIS_SEAM_KEY } from '../events/store.ts'
import type * as StoreModule from '../events/store.ts'

export function clearServingSeams(): void {
  const g = globalThis as Record<string, unknown>
  delete g[MEMORY_SEAM_KEY]
  delete g[REDIS_SEAM_KEY]
}

// `env` is stubbed before the import: store.ts and db/client.ts read
// REDIS_URL and DATABASE_URL at module scope.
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
