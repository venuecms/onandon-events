import { useEffect, useRef, useState } from 'react'

// Whether a CSS media query currently matches, for the cases where a
// `hidden lg:block` class is not enough: a column that CSS hides is still
// mounted, so a component that *fetches* for it has to know it is on screen
// or it pays for a payload nobody can see (VEN-978).
//
// Deliberately not a one-shot read in an effect: a tablet rotated into
// landscape crosses the breakpoint, CSS reveals the column, and a component
// that only sampled at mount would leave it permanently empty.

// The subset of MediaQueryList this needs — small enough to fake in a test,
// and it keeps the DOM type out of the pure part below. The listener pair is
// optional because a runtime is free to not have it: Safari before 14 carried
// only the old `addListener`, and a shim may carry neither.
export type MediaQueryListLike = {
  matches: boolean
  addEventListener?: (type: 'change', listener: () => void) => void
  removeEventListener?: (type: 'change', listener: () => void) => void
}

// Null means "no answer at all": SSR has no window, and matchMedia can be
// missing or throw (lib.dom promises it exists; a runtime is free to
// disagree, and calling an absent one lands in the catch like any other
// failure), or hand back something without a usable `matches`. Same shape as
// client-prefs' degrade-to-unset — a layout question is never worth crashing a
// page over.
//
// A list that can't be *subscribed* to is not null: its `matches` is still a
// real answer, and throwing it away would leave the caller guessing. Deciding
// that here once cost a bug — the guess is `true` for the activity column, so
// a phone behind a matchMedia shim would have paid the read for an aside it
// never paints, which is the waste this all exists to remove.
export function matchMediaList(query: string): MediaQueryListLike | null {
  try {
    if (typeof window === 'undefined') return null
    const list: unknown = window.matchMedia(query)
    if (typeof list !== 'object' || list === null) return null
    if (typeof (list as { matches?: unknown }).matches !== 'boolean') {
      return null
    }
    return list as MediaQueryListLike
  } catch {
    return null
  }
}

// Reports the current match immediately and on every change, and returns the
// unsubscribe. Split out of the hook so the ordering that matters — the first
// report happens before any change can arrive, and the listener is removed on
// cleanup — is testable without a DOM.
//
// Three cases, and all three report *something*: this runs in an effect, so a
// caller left at "unknown" has no way to tell that apart from "the effect
// hasn't run yet", which for a gate keyed on the answer means never acting at
// all.
export function observeMedia(
  list: MediaQueryListLike | null,
  onMatches: (matches: boolean) => void,
  whenUnobservable: boolean,
): () => void {
  // No list: nothing but the caller's guess.
  if (list === null) {
    onMatches(whenUnobservable)
    return () => {}
  }
  onMatches(list.matches)
  const { addEventListener, removeEventListener } = list
  // A list with no listener pair: keep the one-shot answer above and stop
  // there, rather than calling an absent addEventListener and throwing out of
  // an effect — which on a route with an errorComponent replaces the whole
  // page. The cost is a breakpoint crossing that goes unnoticed on a browser
  // old enough not to have the event.
  if (
    typeof addEventListener !== 'function' ||
    typeof removeEventListener !== 'function'
  ) {
    return () => {}
  }
  const onChange = () => onMatches(list.matches)
  addEventListener.call(list, 'change', onChange)
  return () => removeEventListener.call(list, 'change', onChange)
}

// `null` until the first client render has run, like useViewerTimeZone's UTC
// and the activity column's closed preference: SSR and the first client
// render must agree, so "unknown" is a state callers have to handle rather
// than a guess that would hydrate into a mismatch.
//
// `whenUnobservable` is what to assume once the effect has run and found
// nothing to observe — a required argument, because which way that should
// fail is the caller's question, not this hook's.
export function useMediaQuery(
  query: string,
  whenUnobservable: boolean,
): boolean | null {
  const [matches, setMatches] = useState<boolean | null>(null)
  useEffect(
    () => observeMedia(matchMediaList(query), setMatches, whenUnobservable),
    [query, whenUnobservable],
  )
  return matches
}

// Monotonic: true from the first render in which its argument was. Written
// during render rather than in an effect because the value it latches is
// consumed in the same render — and it is idempotent, so a double render
// under StrictMode reaches the same answer.
export function useEverTrue(value: boolean): boolean {
  const ever = useRef(false)
  if (value) ever.current = true
  return ever.current
}

// A media query's answer, latched once true: once the thing gated on it has
// been on screen, narrowing the window again must not re-arm a fetch gate —
// `enabled` going false→true refetches a stale entry, and the payloads these
// gates guard are stale on arrival when degraded, so without the latch a
// window dragged back and forth across a breakpoint re-pays the read on
// every crossing, uncapped. Used by the activity columns and the discovery
// rail; only the viewport is latched, so a closed-preference gate beside it
// can still re-arm on purpose.
export function useOnceOnScreen(onScreen: boolean | null): boolean | null {
  const everOnScreen = useEverTrue(onScreen === true)
  // Still null before the effect has run, so a gate keeps reading it as
  // "not yet" rather than "no".
  return onScreen === null ? null : onScreen || everOnScreen
}
