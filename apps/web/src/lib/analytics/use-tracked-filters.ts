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

// Reports `events filtered` for a feed route, by wrapping the route's own
// apply/clear.
//
// It lives at the route rather than inside EventFilters because the bar is
// not the only thing that filters: /events also narrows by tag from
// InterestChips, using the same apply. Wrapping one component's callbacks
// left that path silently unreported, so the wrapping belongs where the
// callbacks are made.
//
// All of the decision-making is in filter-tracking.ts, which is pure and
// tested. This holds the state and does the two I/O bits: calling the
// route's navigate, and capturing.
//
// The returned `apply`/`clear` are stable as long as the route's own
// callbacks are (they are `useCallback`s over `navigate`), so they can be
// handed to memoized children.
//
// `onClear` is optional because the reset-everything button went with the
// filter bar's Search button (VEN-1081): on the feed routes every filter now
// comes off its own chip, which is a patch, so there is nothing there for a
// clear callback to do. The location control still clears — the geo triple is
// one filter in three params — and is the only caller that passes one.
export function useTrackedFilters(
  search: EventFilters,
  onApply: (patch: Partial<EventFilters>) => void,
  onClear?: () => void,
): {
  apply: (patch: Partial<EventFilters>) => void
  clear: () => void
} {
  const tracking = useRef<FilterTracking>(INITIAL_FILTER_TRACKING)
  // Read by `apply`/`clear` so they can see the current filters without
  // taking `search` as a dependency and churning their identity every time
  // the URL changes.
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

  // Keyed on a signature of the filters rather than on `search`, so an
  // identical search arriving as a fresh object cannot re-run this. That is
  // not an optimization: resolveFilters is specified to be called only when
  // the filters changed, which is what lets it treat an intent that did not
  // land as superseded rather than in flight.
  //
  // The filters themselves come off the ref, which is assigned during render
  // and so already holds the committed value by the time this runs — that
  // keeps the dependency list honest rather than suppressed.
  const signature = searchSignature(search)
  useEffect(() => {
    const resolved = searchRef.current
    const { state, report } = resolveFilters(tracking.current, resolved)
    tracking.current = state
    if (report) track('events filtered', filterProperties(resolved))
  }, [signature])

  return { apply, clear }
}
