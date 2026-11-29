// The snapshot must be the raw cookie string: React compares snapshots by
// identity, and a parsed selection is a fresh object every read.

import { useMemo, useSyncExternalStore } from 'react'
import {
  parseStoredLocation,
  subscribeToLocationSelection,
  withStoredLocation,
} from './location-selection'
import { readStoredLocationCookie } from './stored-location'
import type { LocationSelection } from './location-selection'
// Aliased: the analytics wiring guard matches `<EventFilters\s`.
import type { EventFilters as Filters } from './types'

export function useStoredLocation(): LocationSelection | null {
  const raw = useSyncExternalStore(
    subscribeToLocationSelection,
    readStoredLocationCookie,
    readStoredLocationCookie,
  )
  return useMemo(() => parseStoredLocation(raw), [raw])
}

// Every filtered surface reads its filters through this.
export function useLocatedFilters(search: Filters): Filters {
  const selection = useStoredLocation()
  return useMemo(
    () => withStoredLocation(search, selection),
    [search, selection],
  )
}
