import { useSyncExternalStore } from 'react'

// Whether smash mode is on, held in module memory and nowhere else.
//
// Deliberately not persisted: the issue asks for a reload to turn it off, and
// a module variable gets that for free — there is no storage to clear, no
// init script to run, and no way for a stale flag to greet someone with a
// shattered page they don't remember breaking. It also keeps the server out
// of it: pages here are cached publicly, so the HTML can't vary by viewer
// anyway (see lib/theme/theme.ts for the same constraint).
let smashing = false
const listeners = new Set<() => void>()

export function isSmashing(): boolean {
  return smashing
}

export function setSmashing(next: boolean): void {
  if (next === smashing) return
  smashing = next
  for (const listener of [...listeners]) listener()
}

export function subscribeSmash(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// Always false on the server: the overlay renders nothing in the SSR HTML and
// nothing in the hydration pass that has to match it.
const offOnServer = () => false

export function useSmashing(): boolean {
  return useSyncExternalStore(subscribeSmash, isSmashing, offOnServer)
}
