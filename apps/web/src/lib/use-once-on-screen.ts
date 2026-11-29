import { useRef } from 'react'

// Monotonic: true from the first render in which its argument was. Written
// during render rather than in an effect because the value it latches is
// consumed in the same render — and it is idempotent, so a double render
// under StrictMode reaches the same answer.
export function useEverTrue(value: boolean): boolean {
  const ever = useRef(false)
  if (value) ever.current = true
  return ever.current
}

/**
 * The first value that was not null, until `of` changes. Written during render
 * for the same reason as `useEverTrue`, and idempotent the same way.
 *
 * What it is for: a payload that answered once can answer again with less.
 * `fetchOnboarding` degrades its viewer half to `prefs: null` rather than
 * failing, so a refetch that loses it would re-key a query derived from it —
 * and the component would swap the answer it is already showing for a worse
 * one, with nothing on screen to say why.
 *
 * `of` is whose value it is, and it is not optional: a latch that outlived the
 * viewer it was about would answer a sign-out with the previous account's
 * region. Everything latched here belongs to somebody.
 */
export function useFirstKnown<T>(value: T | null, of: unknown): T | null {
  const known = useRef<{ of: unknown; value: T } | null>(null)
  if (known.current !== null && known.current.of !== of) known.current = null
  if (value !== null && known.current === null) known.current = { of, value }
  return known.current?.value ?? value
}

// Latches on: once a media-gated column has been on screen, narrowing the
// window again must not re-arm its fetch gate. `enabled` going false→true
// refetches a stale entry, and the answers the gated queries refuse to keep
// (activityQuery's, discoveryQuery's) are stale on arrival — so without
// this, dragging a window back and forth across the breakpoint re-pays the
// read on every crossing, uncapped. Shared by the landing page's activity
// column, the discovery rail, and the event page's activity column, because
// three hand-rolled copies of a StrictMode-sensitive render-phase latch is
// how one of them drifts.
//
// Only the viewport is latched, which is all the activity column's gate reads
// since VEN-1062. A caller that adds a gate of its own is free to let it
// re-arm — latching is this hook's answer to the viewport flapping, not a
// rule about everything `enabled` depends on.
export function useOnceOnScreen(onScreen: boolean | null): boolean | null {
  const everOnScreen = useEverTrue(onScreen === true)
  // Still null before the effect has run, so the gate keeps reading it as
  // "not yet" rather than "no".
  return onScreen === null ? null : onScreen || everOnScreen
}
