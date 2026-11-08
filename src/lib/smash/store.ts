import { useSyncExternalStore } from 'react'

// Whether smash mode is on, held in module memory and nowhere else.
//
// Deliberately not persisted: the issue asks for a reload to turn it off, and
// a module variable gets that for free — there is no storage to clear, no
// init script to run, and no way for a stale flag to greet someone with a
// shattered page they don't remember breaking. It also keeps the server out
// of it: pages here are cached publicly, so the HTML can't vary by viewer
// anyway (see lib/theme/theme.ts for the same constraint).
//
// One bit rather than the three phases this had while the mode played a
// synthesised punk band (VEN-1073). The middle phase was a dialog about the
// volume, in front of the mode so nobody was handed music they hadn't asked
// for; with the band gone there is nothing to warn about and nothing to mute,
// and the menu row goes straight in.

let smashing = false
const listeners = new Set<() => void>()

export function isSmashing(): boolean {
  return smashing
}

function moveTo(next: boolean): void {
  // useSyncExternalStore re-reads on every notification, so announcing a
  // state that is already current would re-render the overlay for nothing.
  if (next === smashing) return
  smashing = next
  for (const listener of [...listeners]) listener()
}

// Starting is not a toggle, and starting again mid-session is a no-op. The
// overlay covers the account menu but does not make it untabbable, so the row
// can still be reached by keyboard — and a second start would remount
// SmashStageView, throwing away the screenshot, the holes and every shard
// lying on them to photograph the overlay now covering the page.
export function startSmashing(): void {
  moveTo(true)
}

export function stopSmashing(): void {
  moveTo(false)
}

export function subscribeSmash(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// Always off on the server: the overlay renders nothing in the SSR HTML and
// nothing in the hydration pass that has to match it.
const offOnServer = () => false

export function useSmashing(): boolean {
  return useSyncExternalStore(subscribeSmash, isSmashing, offOnServer)
}
