import { useEffect, useState } from 'react'

// SSR and the first client render format dates in UTC so the hydrated tree
// matches the server HTML exactly; after mount we re-render once in the
// viewer's real zone. This avoids hydration mismatches without
// suppressHydrationWarning (which only covers one element level anyway).
export function useViewerTimeZone(): string {
  const [zone, setZone] = useState('UTC')
  useEffect(() => {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (resolved) setZone(resolved)
  }, [])
  return zone
}
