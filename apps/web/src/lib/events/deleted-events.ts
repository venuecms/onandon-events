// Held for the life of the document: component state is lost on remount, and
// the index keeps serving the deleted record for its cache window.

import { useCallback, useSyncExternalStore } from 'react'

// Dids and rkeys cannot contain '/', so this join is unambiguous.
export function deletedEventKey(did: string, rkey: string): string {
  return `${did}/${rkey}`
}

const EMPTY: ReadonlySet<string> = new Set()

// Replaced, not mutated: a useSyncExternalStore snapshot must change identity.
let deleted: ReadonlySet<string> = EMPTY

// Plain callbacks: this module also loads in the server render, which has no DOM.
const watchers = new Set<() => void>()

function subscribe(onChange: () => void): () => void {
  watchers.add(onChange)
  return () => {
    watchers.delete(onChange)
  }
}

function announce(next: ReadonlySet<string>): void {
  deleted = next
  for (const watcher of watchers) watcher()
}

export function markEventDeleted(did: string, rkey: string): void {
  const key = deletedEventKey(did, rkey)
  if (deleted.has(key)) return
  announce(new Set(deleted).add(key))
}

export function forgetDeletedEvents(): void {
  announce(EMPTY)
}

export function isEventDeleted(did: string, rkey: string): boolean {
  return deleted.has(deletedEventKey(did, rkey))
}

// Always empty on the server, where module state is shared across requests.
const onServer = () => EMPTY
const currentSet = () => deleted

export function useEventDeleted(did: string, rkey: string): boolean {
  const snapshot = useCallback(() => isEventDeleted(did, rkey), [did, rkey])
  return useSyncExternalStore(subscribe, snapshot, () => false)
}

export function useDeletedEvents(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, currentSet, onServer)
}
