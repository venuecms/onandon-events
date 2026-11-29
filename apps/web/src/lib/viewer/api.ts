import { api } from '#/lib/api/client'
import type { RequestOptions } from '@onandon/events-api-client'
import type { EventRef } from '@onandon/events-contracts'
import type { ViewerEventState } from './types'

export function fetchViewerEventState(
  ref: EventRef,
  options?: RequestOptions,
): Promise<ViewerEventState> {
  return api().events.viewerState(ref, options)
}
