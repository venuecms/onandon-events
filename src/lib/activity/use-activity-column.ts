// The self-fetching activity column, as a hook: the breakpoint gate, its
// latch, the three-state read and the "was it waited on" latch that the
// landing page's public column and the event page's account column share
// (VEN-1037). One implementation because the rules in here are subtle and
// comment-load-bearing — 'idle' vs 'paused', keeping stale data through a
// failed re-read, never re-arming the fetch gate on a breakpoint crossing —
// and a second executable copy is where a fix to one column silently misses
// the other.

import { useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useMediaQuery } from '#/lib/use-media-query'
import { ACTIVITY_COLUMN_MEDIA, shouldFetchActivityColumn } from './column'
import { degradedActivity } from './types'
import type { QueryKey, UseQueryOptions } from '@tanstack/react-query'
import type { ActivityPayload } from './types'

// Monotonic: true from the first render in which its argument was. Written
// during render rather than in an effect because the value it latches is
// consumed in the same render — and it is idempotent, so a double render
// under StrictMode reaches the same answer.
export function useEverTrue(value: boolean): boolean {
  const ever = useRef(false)
  if (value) ever.current = true
  return ever.current
}

// Latches on: once the column has been on screen, narrowing the window again
// must not re-arm the fetch gate. `enabled` going false→true refetches a
// stale entry, and a degraded payload is stale on arrival (the activity
// queries' staleTime is 0 for the answers they refuse to keep) — so without
// this, dragging a window back and forth across the breakpoint re-pays the
// read on every crossing, uncapped. The same reason refetchOnWindowFocus is
// off on those queries.
//
// Only the viewport is latched. The closed preference re-arms the gate on
// purpose: reopening a column the viewer collapsed is exactly when to go and
// get one.
export function useOnceOnScreen(onScreen: boolean | null): boolean | null {
  const everOnScreen = useEverTrue(onScreen === true)
  // Still null before the effect has run, so the gate keeps reading it as
  // "not yet" rather than "no".
  return onScreen === null ? null : onScreen || everOnScreen
}

// What a self-fetching activity column renders from. `payload` is undefined
// while the column is fetching, and for as long as it has decided not to;
// `waited` says whether an announcement about the outcome would be reporting
// on a wait that actually happened.
export type ActivityColumnRead = {
  payload: ActivityPayload | undefined
  pending: boolean
  waited: boolean
}

export function useActivityColumn<TKey extends QueryKey>({
  query,
  closed,
  whenUnobservable,
  signedIn,
}: {
  query: UseQueryOptions<ActivityPayload, Error, ActivityPayload, TKey>
  // The viewer's collapse preference, null while unread; a column with no ✕
  // pins this open (false).
  closed: boolean | null
  // What to guess when the breakpoint can't be observed at all — the cost of
  // guessing wrong differs per page, so the caller owns the bet (see the
  // landing column's `true` vs the discovery rail's `false`).
  whenUnobservable: boolean
  // Shapes the degraded payload a failed round trip renders as.
  signedIn: boolean
}): ActivityColumnRead {
  // The viewport half of the column's `hidden lg:block`, latched once seen.
  // Deliberately no extra enabled input: everything ANDed into this gate has
  // to be latched or constant, or a value flipping false→true re-arms the
  // fetch and re-pays a stale read per flip — a caller that can know up
  // front the read would be refused should not mount this hook at all.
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
  // Meant to have a payload, hasn't got one, and hasn't finished trying.
  const pending = wanted && data === undefined && !settledEmpty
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
  const payload = settledEmpty && isError ? degradedActivity(signedIn) : data
  // Only a column that was actually waited on has something to announce: a
  // return visit inside the query's window paints from cache with `pending`
  // never true, and reporting an item count nobody waited for is idle-page
  // noise. Latched rather than momentary, so the outcome still lands after
  // the wait it followed.
  const waited = useEverTrue(pending)
  return { payload, pending, waited }
}
