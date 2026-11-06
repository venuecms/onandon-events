// The self-fetching activity column, as a hook: the breakpoint gate, its
// latch, the three-state read, the collapse preference and the live-region
// wording that the landing page's public column and the event page's account
// column share (VEN-1037). One implementation because the rules in here are
// subtle and comment-load-bearing — 'idle' vs 'paused', keeping stale data
// through a failed re-read, never re-arming the fetch gate on a breakpoint
// crossing — and a second executable copy is where a fix to one column
// silently misses the other.

import { useCallback, useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { readPref, writePref } from '#/lib/client-prefs'
import {
  useEverTrue,
  useMediaQuery,
  useOnceOnScreen,
} from '#/lib/use-media-query'
import {
  ACTIVITY_COLUMN_MEDIA,
  activityColumnStatus,
  shouldFetchActivityColumn,
} from './column'
import { degradedActivity } from './types'
import type { QueryKey, UseQueryOptions } from '@tanstack/react-query'
import type { ActivityPayload } from './types'

const ACTIVITY_CLOSED_KEY = 'atoll:activity-feed-closed'

// The activity column's ✕, as one preference across every surface that
// mounts the column: a viewer who closed it has said they don't want it, on
// the event page as much as on the landing page. Read after mount (same
// pattern as CalendarExport's origin) so SSR and first client render agree;
// `null` until then, because painting the open column first and then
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

// What a self-fetching activity column renders from. `payload` is undefined
// while the column is fetching, and for as long as it has decided not to;
// `status` is the live region's text — worded by activityColumnStatus, and
// empty until a wait actually happened, so a return visit that paints from
// cache never narrates an item count nobody waited for.
export type ActivityColumnRead = {
  payload: ActivityPayload | undefined
  pending: boolean
  status: string
}

export function useActivityColumn<TKey extends QueryKey>({
  query,
  closed,
  whenUnobservable,
  viewerDid,
}: {
  query: UseQueryOptions<ActivityPayload, Error, ActivityPayload, TKey>
  // The viewer's collapse preference (useActivityColumnClosed), null while
  // unread.
  closed: boolean | null
  // What to guess when the breakpoint can't be observed at all — the cost of
  // guessing wrong differs per page, so the caller owns the bet (see the
  // discovery rail's `false` against the columns' `true`).
  whenUnobservable: boolean
  // Who is looking — it shapes the degraded payload a failed round trip
  // renders as, and taking the DID rather than a boolean keeps this half
  // from disagreeing with the viewer already baked into `query`'s key.
  viewerDid: string | null
}): ActivityColumnRead {
  // The viewport half of the column's `hidden lg:block`, latched once seen
  // (see useOnceOnScreen for why). Deliberately nothing else ANDed into this
  // gate: everything feeding it has to be latched or re-arm on purpose — the
  // closed preference does, since reopening a column the viewer collapsed is
  // exactly when to go and get one.
  const onScreen = useOnceOnScreen(
    useMediaQuery(ACTIVITY_COLUMN_MEDIA, whenUnobservable),
  )
  const wanted = shouldFetchActivityColumn(closed, onScreen)
  const { data, isError, fetchStatus } = useQuery({
    ...query,
    enabled: wanted,
  })
  // Nothing to show and nothing on its way to change that. `fetchStatus`
  // rather than `isFetching`, because query-core also parks a read at
  // 'paused' — offline, or a retry whose backoff elapsed while the tab was
  // unfocused — where isFetching is false and yet something is still owed.
  // Only 'idle' means the column has been answered as far as it is going to
  // be.
  const settledEmpty = wanted && data === undefined && fetchStatus === 'idle'
  // Meant to have a payload, hasn't got one, and hasn't finished trying —
  // `settledEmpty`'s complement while a payload is owed, said directly.
  const pending = wanted && data === undefined && fetchStatus !== 'idle'
  // The round trip itself failing, as opposed to the payload's own failures,
  // which come back as `degraded`. Only when there is nothing to show,
  // though: query-core keeps the last data through an error and still
  // reports `status: 'error'`, so on `isError` alone a failed background
  // re-read — refetchOnReconnect is on — would replace a column the viewer
  // is reading with "couldn't be loaded". With data in hand the stale answer
  // is the better one, and the next successful read repairs it silently.
  // (`settledEmpty` is not guarding the retry case: a dataless entry's error
  // is cleared the moment the next attempt starts, so isError is already
  // false there.)
  const payload =
    settledEmpty && isError ? degradedActivity(viewerDid !== null) : data
  // Only a column that was actually waited on has something to announce: a
  // return visit inside the query's window paints from cache with `pending`
  // never true, and reporting an item count nobody waited for is idle-page
  // noise. Latched rather than momentary, so the outcome still lands after
  // the wait it followed. Worded here, once, for both columns.
  const waited = useEverTrue(pending)
  const status = waited ? activityColumnStatus(closed, pending, payload) : ''
  return { payload, pending, status }
}
