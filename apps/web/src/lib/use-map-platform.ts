import { detectMapPlatform } from '#/lib/map/links'
import { useHydrated } from '#/lib/use-hydrated'
import type { MapPlatform } from '#/lib/map/links'

// Null until hydrated: the SSR HTML is shared by every device. Callers deciding
// whether to open a new tab must not treat null as 'web'.
export function useMapPlatform(): MapPlatform | null {
  if (!useHydrated()) return null
  return detectMapPlatform(navigator.userAgent, navigator.maxTouchPoints)
}
