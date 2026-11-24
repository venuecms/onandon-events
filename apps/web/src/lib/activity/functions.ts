import { createServerFn } from '@tanstack/react-start'
import { accountRefInputSchema } from '@onandon/events-contracts'
import {
  readAccountActivity,
  readActivity,
} from '@onandon/events-core/activity/read'
import { getSession } from '#/lib/auth/session'
import type { ActivityPayload } from './types'

// Adapters. What each payload is scoped to, and why the account read is
// deliberately not scoped to the viewer's graph, lives in
// @onandon/events-core/activity/read.

export const fetchActivity = createServerFn({ method: 'GET' }).handler(
  (): Promise<ActivityPayload> => readActivity(getSession),
)

export const fetchAccountActivity = createServerFn({ method: 'GET' })
  // Junk params must be rejected here, not surface downstream: the DID is fed
  // into store lookups, and the event page gates its column on the same isDid
  // charset check the venue route 404s on.
  .validator((data: unknown) => accountRefInputSchema.parse(data))
  .handler(({ data }): Promise<ActivityPayload> =>
    readAccountActivity(getSession, data),
  )
