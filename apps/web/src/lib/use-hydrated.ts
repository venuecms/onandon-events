import { useSyncExternalStore } from 'react'

// False through the server render and the hydration pass that has to match it;
// true from the first render after, and true immediately on anything mounted
// by a client navigation.
//
// A page that streams its body renders its chrome before the payload, so a
// control shaped by that payload is absent from the SSR HTML and present on
// the client, where the query cache was hydrated before React rendered. That
// mismatch makes React throw the whole tree away.
//
// useSyncExternalStore rather than useState + useEffect, because React calls
// `getServerSnapshot` for the hydration render and `getSnapshot` after — so a
// component mounted by a client navigation reads `true` on its first render.
// A mount effect cannot tell the two cases apart and would flash the pending
// state on every navigation.
//
// The store never changes, so `subscribe` has nothing to do.
const subscribe = () => () => {}
const onClient = () => true
const onServer = () => false

export function useHydrated(): boolean {
  return useSyncExternalStore(subscribe, onClient, onServer)
}
