import { useSyncExternalStore } from 'react'

// False through the server render and the hydration pass that has to match
// it; true from the first render after, and true immediately on anything
// mounted by a client navigation.
//
// The problem it exists for (VEN-996): a page that streams its body renders
// its chrome *before* the payload, so a control shaped by that payload is
// absent from the SSR HTML — and then present on the client, where the query
// cache was hydrated before React ever rendered. React compares the first
// client render against the server's markup, so "absent, then present" is a
// hydration mismatch and React throws the whole tree away and rebuilds it.
// Holding the first client render to the server's answer is the fix.
//
// useSyncExternalStore rather than useState + useEffect (the way
// useViewerTimeZone does it) for one reason that matters here: React calls
// `getServerSnapshot` for the hydration render and `getSnapshot` for every
// render after, so a component *mounted by a client navigation* reads `true`
// on its very first render and never flickers. A mount effect cannot tell
// those two cases apart and would flash the pending state on every
// navigation.
//
// The store never changes, so `subscribe` has nothing to do; React calls it
// once and keeps the returned unsubscribe.
const subscribe = () => () => {}
const onClient = () => true
const onServer = () => false

export function useHydrated(): boolean {
  return useSyncExternalStore(subscribe, onClient, onServer)
}
