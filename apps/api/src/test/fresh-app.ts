import { vi } from 'vitest'
import type { ApiApp } from '../app.ts'

// A service whose module graph is new, and with it the read-through cache's
// in-process layer.
//
// `cache.ts` memoizes at module scope for two minutes, which is the whole
// point of it in production and a trap in a suite: without a reset, the second
// test to ask for the same page is answered from the store the first test
// seeded. Every route test that seeds builds its app through here.
export async function freshApp(): Promise<ApiApp> {
  vi.resetModules()
  const { createApp } = await import('../app.ts')
  return createApp()
}

/** The CDN policy header, or null when the answer was left dynamic. */
export function cdnPolicy(response: Response): string | null {
  return response.headers.get('cdn-cache-control')
}
