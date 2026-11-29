import { useCallback, useEffect, useRef } from 'react'
import { track } from './client'
import { filterProperties } from './events'
import {
  INITIAL_FILTER_TRACKING,
  requestFilters,
  resolveFilters,
  searchSignature,
} from './filter-tracking'
import type { FilterIntent, FilterTracking } from './filter-tracking'
import type { EventFilters } from '#/lib/events/types'

// Wraps the route's apply/clear rather than EventFilters' callbacks, because
// other controls (InterestChips) filter through the same apply.
export function useTrackedFilters(
  search: EventFilters,
  onApply: (patch: Partial<EventFilters>) => void,
  onClear?: () => void,
): {
  apply: (patch: Partial<EventFilters>) => void
  clear: () => void
} {
  const tracking = useRef<FilterTracking>(INITIAL_FILTER_TRACKING)
  // Lets `apply`/`clear` read the filters without churning their identity.
  const searchRef = useRef(search)
  searchRef.current = search

  const request = useCallback((intent: FilterIntent) => {
    tracking.current = requestFilters(
      tracking.current,
      intent,
      searchRef.current,
    )
  }, [])

  const apply = useCallback(
    (patch: Partial<EventFilters>) => {
      request({ kind: 'patch', patch })
      onApply(patch)
    },
    [onApply, request],
  )

  const clear = useCallback(() => {
    request({ kind: 'clear' })
    onClear?.()
  }, [onClear, request])

  // Keyed on the signature, not `search`: resolveFilters must run only when the
  // filters actually changed.
  const signature = searchSignature(search)
  useEffect(() => {
    const resolved = searchRef.current
    const { state, report } = resolveFilters(tracking.current, resolved)
    tracking.current = state
    if (report) track('events filtered', filterProperties(resolved))
  }, [signature])

  return { apply, clear }
}
