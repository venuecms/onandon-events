// Which events this document has deleted (VEN-1145).
//
// Not component state, which is where it started and which a remount loses:
// `deleted` held in the card meant the Images switch — grid to list and back,
// no navigation and no refetch — put the deleted card back on the page, menu
// and all. Nor the query cache, which is the right home for an answer a read
// can repair and this is the opposite: the record is gone from the author's
// repo, so the client knows something no read of the index will say for the
// two minutes its caches hold (see use-delete-event).
//
// So it is a set for the life of the document, which is also what makes every
// surface agree: the same event carded in For You, listed in the Saved agenda
// and carded again on its publisher's page reads deleted on all three.

import { useCallback, useSyncExternalStore } from 'react'

// Dids and rkeys cannot contain '/', so this join is unambiguous — the same
// key core's refKey builds, and collection-blind for the same reason: the
// delete takes the record out of every collection it could be in.
export function deletedEventKey(did: string, rkey: string): string {
  return `${did}/${rkey}`
}

const EMPTY: ReadonlySet<string> = new Set()

// Replaced rather than mutated: a useSyncExternalStore snapshot has to change
// identity to be seen, and the subscribers that want the whole set read it
// directly. A delete is rare enough that copying costs nothing.
let deleted: ReadonlySet<string> = EMPTY

// A press is not a navigation, so nothing re-renders by itself. Plain
// callbacks, like the Images switch's: this module is imported by the server
// render, which has no DOM to dispatch on.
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

/** Record a confirmed delete, and redraw every surface showing that event. */
export function markEventDeleted(did: string, rkey: string): void {
  const key = deletedEventKey(did, rkey)
  if (deleted.has(key)) return
  announce(new Set(deleted).add(key))
}

/** For tests, which share this module across cases. */
export function forgetDeletedEvents(): void {
  announce(EMPTY)
}

/** The same answer outside a render, which is what the snapshots below read. */
export function isEventDeleted(did: string, rkey: string): boolean {
  return deleted.has(deletedEventKey(did, rkey))
}

// Always empty on the server: this module is shared across requests there, and
// a delete only ever happens in a browser — so the one thing a server snapshot
// could report is another viewer's.
const onServer = () => EMPTY
const currentSet = () => deleted

export function useEventDeleted(did: string, rkey: string): boolean {
  const snapshot = useCallback(() => isEventDeleted(did, rkey), [did, rkey])
  return useSyncExternalStore(subscribe, snapshot, () => false)
}

/**
 * The whole set, for a surface that filters a list rather than drawing one
 * card — the agenda, which has no card to put a placeholder in and so drops
 * the row instead.
 */
export function useDeletedEvents(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, currentSet, onServer)
}
