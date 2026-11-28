import { api } from '#/lib/api/client'
import type { RequestOptions } from '@onandon/events-api-client'
import type { EventRef } from '@onandon/events-contracts'
import type { ViewerEventState } from './types'

// Everything on an event page that belongs to the viewer looking at it, in one
// round trip — see @onandon/events-core/viewer/read for why it is one call and not two.
export function fetchViewerEventState(
  ref: EventRef,
  options?: RequestOptions,
): Promise<ViewerEventState> {
  return api().events.viewerState(ref, options)
}
