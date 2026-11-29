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
  pending: boolean
  status: string
}

export function useActivityColumn<TKey extends readonly unknown[]>(
  options: UseQueryOptions<ActivityPayload, Error, ActivityPayload, TKey> & {
    queryKey: TKey
  },
): ActivityColumnState {
  const t = useTranslate()
  // `true` where unobservable: a painted column must not sit empty because
  // matchMedia was denied.
  const onScreen = useMediaQuery(ACTIVITY_COLUMN_MEDIA, true)
  const screened = useOnceOnScreen(onScreen)
  const wanted = shouldFetchActivityColumn(screened)
  const { data, isError, fetchStatus } = useQuery({
    ...options,
    enabled: wanted,
  })
  // `fetchStatus`, not `isFetching`: a 'paused' read is still owed but
  // isFetching is false.
  const settledEmpty = wanted && data === undefined && fetchStatus === 'idle'
  const reading = wanted && data === undefined && !settledEmpty
  // Only with nothing to show: query-core keeps data through a failed refetch,
  // and stale beats an error.
  const payload = settledEmpty && isError ? degradedActivity(false) : data
  // Latched, and off the read rather than the viewport, so cache hits stay
  // quiet.
  const waited = useEverTrue(reading)
  const status = waited ? activityColumnStatus(t, reading, payload) : ''
  // `screened` is null through SSR and hydration; drawing the stand-in then
  // starts no read.
  const pending = reading || screened === null
  return { payload, pending, status }
}
