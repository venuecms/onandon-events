import { useEffect, useState } from 'react'

// UTC through SSR and the hydration render so the markup matches; the
// viewer's zone from the render after mount.
export function useViewerTimeZone(): string {
  const [zone, setZone] = useState('UTC')
  useEffect(() => {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (resolved) setZone(resolved)
  }, [])
  return zone
}
