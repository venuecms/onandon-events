import { useSyncExternalStore } from 'react'

// False through SSR and the hydration render, true afterwards (and at once for
// client-navigation mounts), so payload-shaped chrome can't mismatch on hydration.
const subscribe = () => () => {}
const onClient = () => true
const onServer = () => false

export function useHydrated(): boolean {
  return useSyncExternalStore(subscribe, onClient, onServer)
}
