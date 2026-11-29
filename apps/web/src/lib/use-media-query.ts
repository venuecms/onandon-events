import { useEffect, useState } from 'react'

// For when CSS hiding isn't enough: a hidden column is still mounted and would
// still fetch. Subscribes rather than sampling once, so a rotation is noticed.

// Listener pair optional: Safari < 14 has only `addListener`; shims may lack both.
export type MediaQueryListLike = {
  matches: boolean
  addEventListener?: (type: 'change', listener: () => void) => void
  removeEventListener?: (type: 'change', listener: () => void) => void
}

// Null when there's no usable answer (SSR, matchMedia missing or throwing). A
// list that can't be subscribed to still returns: its `matches` is real.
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

// Always reports something, synchronously first: the caller can't otherwise
// tell "unobservable" from "effect hasn't run".
export function observeMedia(
  list: MediaQueryListLike | null,
  onMatches: (matches: boolean) => void,
  whenUnobservable: boolean,
): () => void {
  if (list === null) {
    onMatches(whenUnobservable)
    return () => {}
  }
  onMatches(list.matches)
  const { addEventListener, removeEventListener } = list
  // No listener pair: keep the one-shot answer rather than throw from an effect.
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

// Null until mounted so SSR and hydration agree. `whenUnobservable` is
// required because which way to fail is the caller's decision.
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
