import { useRef } from 'react'

// Written during render because the value is consumed in the same render;
// idempotent, so StrictMode double renders agree.
export function useEverTrue(value: boolean): boolean {
  const ever = useRef(false)
  if (value) ever.current = true
  return ever.current
}

/**
 * Keeps the first non-null value until `of` (its owner) changes, so a degraded
 * refetch can't replace a good answer and a sign-out can't leak the last one.
 */
export function useFirstKnown<T>(value: T | null, of: unknown): T | null {
  const known = useRef<{ of: unknown; value: T } | null>(null)
  if (known.current !== null && known.current.of !== of) known.current = null
  if (value !== null && known.current === null) known.current = { of, value }
  return known.current?.value ?? value
}

// Latches the viewport only: re-enabling a gated query refetches, so a window
// dragged across the breakpoint would re-pay the read on every crossing.
export function useOnceOnScreen(onScreen: boolean | null): boolean | null {
  const everOnScreen = useEverTrue(onScreen === true)
  // Null still means "not yet", not "no".
  return onScreen === null ? null : onScreen || everOnScreen
}
