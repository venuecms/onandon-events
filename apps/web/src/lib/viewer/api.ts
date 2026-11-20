import { api } from '#/lib/api/client'
import type { RequestOptions } from '@atoll/api-client'
import type { EventRef } from '@atoll/contracts'
import type { ViewerEventState } from './types'

// Everything on an event page that belongs to the viewer looking at it, in one
// round trip — see @atoll/core/viewer/read for why it is one call and not two.
export function fetchViewerEventState(
  ref: EventRef,
  options?: RequestOptions,
): Promise<ViewerEventState> {
  return api().events.viewerState(ref, options)
}
