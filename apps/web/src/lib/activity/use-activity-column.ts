import { useQuery } from '@tanstack/react-query'
import { useTranslate } from '#/lib/i18n/context'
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

export type ActivityColumnState = {
  payload: ActivityPayload | undefined
  // Whether the column should draw its stand-in: a read in flight, or a
  // viewport not yet known. See the two locals at the bottom of the hook.
  pending: boolean
  status: string
}

// The self-fetching activity column's whole state machine, shared by the
// signed-out landing column and the event page's account column so the
// hard-won parts — the viewport fetch gate, the latch, the fetchStatus
// reading, the degrade fold, the latched announcement — cannot drift between
// the two pages that need them (VEN-1037).
//
// The column asks for itself, and only once it knows it will be painted:
// past the breakpoint the aside is hidden below. On a phone that is never,
// so the column costs no read there (see activity/column.ts).
export function useActivityColumn<TKey extends readonly unknown[]>(
  options: UseQueryOptions<ActivityPayload, Error, ActivityPayload, TKey> & {
    queryKey: TKey
  },
): ActivityColumnState {
  const t = useTranslate()
  // `true` where the breakpoint can't be observed at all: a column CSS is
  // painting must not sit empty forever because matchMedia was denied. See
  // useMediaQuery — the cost of guessing wrong is one read for a column the
  // viewer can't see.
  const onScreen = useMediaQuery(ACTIVITY_COLUMN_MEDIA, true)
  const screened = useOnceOnScreen(onScreen)
  const wanted = shouldFetchActivityColumn(screened)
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
  const reading = wanted && data === undefined && !settledEmpty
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
  // return visit inside the query's window paints from cache with `reading`
  // never true, and reporting an item count nobody waited for is idle-page
  // noise. Latched rather than momentary, so the outcome still lands after
  // the wait it followed.
  //
  // Off the read, not off what the column draws: the viewport below is
  // unknown on every first render, so announcing from that would open every
  // visit with "Loading activity…" — including the cache hits this is here
  // to keep quiet.
  const waited = useEverTrue(reading)
  const status = waited ? activityColumnStatus(t, reading, payload) : ''
  // What the column should *draw*, which is a wider question than whether a
  // read is in flight (VEN-1076). The viewport is read in an effect, so
  // `screened` is null for the SSR pass and for the render the page hydrates
  // through — and a column that drew nothing there blanks for a painted frame
  // between the page skeleton's stand-in for this track and its own. Drawing
  // the stand-in starts no read, which is all shouldFetchActivityColumn is
  // guarding: below lg the aside is `hidden` outright, so it is markup nobody
  // is shown.
  const pending = reading || screened === null
  return { payload, pending, status }
}
