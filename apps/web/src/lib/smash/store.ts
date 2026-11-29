import { useSyncExternalStore } from 'react'

// Module memory only, so a reload turns it off. Never persist it.

let smashing = false
const listeners = new Set<() => void>()

export function isSmashing(): boolean {
  return smashing
}

function moveTo(next: boolean): void {
  if (next === smashing) return
  smashing = next
  for (const listener of [...listeners]) listener()
}

// Not a toggle: the overlay leaves the menu tabbable, and a second start would
// remount the stage and screenshot the overlay.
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

const offOnServer = () => false

export function useSmashing(): boolean {
  return useSyncExternalStore(subscribeSmash, isSmashing, offOnServer)
}
