import { useCallback, useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { readPref, writePref } from '#/lib/client-prefs'
import { useMediaQuery } from '#/lib/use-media-query'
import { useEverTrue, useOnceOnScreen } from '#/lib/use-once-on-screen'
import {
  ACTIVITY_COLUMN_MEDIA,
  activityColumnStatus,
  shouldFetchActivityColumn,
} from './column'
import { degradedActivity } from './types'
import type { UseQueryOptions } from '@tanstack/react-query'
import type { ActivityPayload } from './types'

const ACTIVITY_CLOSED_KEY = 'atoll:activity-feed-closed'

// Closable per the design's ✕, on every page that draws the column — a
// viewer who dismissed it on the landing page has said they don't want it,
// and an event page that brought it back anyway would un-make that choice
// (and re-pay the fetch behind it). The preference is read after mount
// (same pattern as CalendarExport's origin) so SSR and first client render
// agree; `null` until then, because painting the open column first and then
// collapsing it would shift the whole page for viewers who closed it.
export function useActivityColumnClosed(): [
  boolean | null,
  (next: boolean) => void,
] {
  const [closed, setClosed] = useState<boolean | null>(null)
  useEffect(() => {
    setClosed(readPref(ACTIVITY_CLOSED_KEY) === '1')
  }, [])
  // Stable, so the setter crossing into ActivityAside as a prop is not a new
  // value on every render of a column that re-renders per query state.
  const setClosedPersisted = useCallback((next: boolean) => {
    setClosed(next)
    writePref(ACTIVITY_CLOSED_KEY, next ? '1' : null)
  }, [])
  return [closed, setClosedPersisted]
}

export type ActivityColumnState = {
  payload: ActivityPayload | undefined
  pending: boolean
  status: string
  closed: boolean | null
  setClosed: (next: boolean) => void
}

// The self-fetching activity column's whole state machine, shared by the
// signed-out landing column and the event page's account column so the
// hard-won parts — the closed/viewport fetch gates, the latch, the
// fetchStatus reading, the degrade fold, the latched announcement — cannot
// drift between the two pages that need them (VEN-1037).
//
// The column asks for itself, and only once it knows it will be painted —
// open, and past the breakpoint the aside is hidden below. On a phone that
// is never, so the column costs no read there (see activity/column.ts).
export function useActivityColumn<TKey extends readonly unknown[]>(
  options: UseQueryOptions<ActivityPayload, Error, ActivityPayload, TKey> & {
    queryKey: TKey
  },
): ActivityColumnState {
  const [closed, setClosed] = useActivityColumnClosed()
  // `true` where the breakpoint can't be observed at all: a column CSS is
  // painting must not sit empty forever because matchMedia was denied. See
  // useMediaQuery — the cost of guessing wrong is one read for a column the
  // viewer can't see.
  const onScreen = useMediaQuery(ACTIVITY_COLUMN_MEDIA, true)
  const wanted = shouldFetchActivityColumn(closed, useOnceOnScreen(onScreen))
  const { data, isError, fetchStatus } = useQuery({
    ...options,
    enabled: wanted,
  })
  // Nothing to show and nothing on its way to change that. `fetchStatus`
  // rather than `isFetching`, because query-core also parks a read at
  // 'paused' — offline, or a retry whose backoff elapsed while the tab was
  // unfocused — where isFetching is false and yet something is still owed.
  // Only 'idle' means the column has been answered as far as it is going to
  // be.
  const settledEmpty = wanted && data === undefined && fetchStatus === 'idle'
  // Meant to have a payload, hasn't got one, and hasn't finished trying.
  const pending = wanted && data === undefined && !settledEmpty
  // The round trip itself failing, as opposed to the payload's own failures,
  // which come back as `degraded`. There is no loader to reject here, and
  // the column is secondary to the page beside it — so it degrades in place
  // rather than replacing that page. Only when there is nothing to show,
  // though: query-core keeps the last data through an error and still
  // reports `status: 'error'`, so on `isError` alone a failed background
  // re-read — refetchOnReconnect is on — would replace a column the viewer
  // is reading with "couldn't be loaded". With data in hand the stale answer
  // is the better one, and the next successful read repairs it silently.
  const payload = settledEmpty && isError ? degradedActivity(false) : data
  // Only a column that was actually waited on has something to announce: a
  // return visit inside the query's window paints from cache with `pending`
  // never true, and reporting an item count nobody waited for is idle-page
  // noise. Latched rather than momentary, so the outcome still lands after
  // the wait it followed.
  const waited = useEverTrue(pending)
  const status = waited ? activityColumnStatus(closed, pending, payload) : ''
  return { payload, pending, status, closed, setClosed }
}
