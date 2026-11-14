// The stored location as React state (VEN-1085).
//
// The location used to live in the URL, so a pick was a navigation and every
// reader re-rendered because the router's own external store changed. Now the
// pick writes a cookie, which React cannot see — so the cookie is subscribed
// to as what it is: an external store, read during render on both sides of
// the SSR boundary and re-read when a write announces itself.
//
// useSyncExternalStore rather than an effect that copies the cookie into
// state, because the server render needs the answer too: an effect would
// paint "Anywhere" and an unlocated feed first, and the located one after
// hydration, which is the flicker (and the double read) the persistence
// exists to prevent.
//
// The snapshot is the raw cookie string, and has to be: React compares
// snapshots by identity, so returning a parsed selection — a fresh object on
// every read — would re-render in a loop. Parsing happens behind a useMemo
// instead, once per actual change.

import { useMemo, useSyncExternalStore } from 'react'
import {
  parseStoredLocation,
  subscribeToLocationSelection,
  withStoredLocation,
} from './location-selection'
import { readStoredLocationCookie } from './stored-location'
import type { LocationSelection } from './location-selection'
// Aliased as the routes alias it: the analytics wiring guard recognizes the
// component of the same name by its opening-tag spelling, which a generic
// type position would otherwise reproduce.
import type { EventFilters as Filters } from './types'

export function useStoredLocation(): LocationSelection | null {
  const raw = useSyncExternalStore(
    subscribeToLocationSelection,
    readStoredLocationCookie,
    readStoredLocationCookie,
  )
  return useMemo(() => parseStoredLocation(raw), [raw])
}

// What a feed actually reads: the URL's filters, searched where the store
// says. The one hook every filtered surface calls, so none of them can go on
// reading a location off the URL that no longer carries one — and so a pick
// in the header reaches the feed on the same render it reaches the control.
export function useLocatedFilters(search: Filters): Filters {
  const selection = useStoredLocation()
  return useMemo(
    () => withStoredLocation(search, selection),
    [search, selection],
  )
}
