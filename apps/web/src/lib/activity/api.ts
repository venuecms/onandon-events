import { api } from '#/lib/api/client'
import type { RequestOptions } from '@onandon/events-api-client'
import type { AccountRef } from '@onandon/events-contracts'
import type { ActivityPayload } from './types'

// What each payload is scoped to, and why the account read is deliberately not
// scoped to the viewer's graph, lives in @onandon/events-core/activity/read.

export function fetchActivity(
  options?: RequestOptions,
): Promise<ActivityPayload> {
  return api().activity.viewer(options)
}

export function fetchAccountActivity(
  ref: AccountRef,
  options?: RequestOptions,
): Promise<ActivityPayload> {
  return api().activity.account(ref, options)
}
