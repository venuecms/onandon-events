import { vi } from 'vitest'
import type { ApiApp } from '../app.ts'

// A fresh module graph resets `cache.ts`'s in-process layer, or a test is answered from what an earlier one seeded.
export async function freshApp(): Promise<ApiApp> {
  vi.resetModules()
  const { createApp } = await import('../app.ts')
  return createApp()
}

/** The CDN policy header, or null when the answer was left dynamic. */
export function cdnPolicy(response: Response): string | null {
  return response.headers.get('cdn-cache-control')
}
