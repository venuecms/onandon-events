import { createServerFn } from '@tanstack/react-start'
import { eventRefInputSchema } from '@onandon/contracts'
import { readViewerEventState } from '@onandon/core/viewer/read'
import { getSession } from '#/lib/auth/session'
import type { EventRef } from '@onandon/contracts'
import type { ViewerEventState } from './types'

// Everything on an event page that belongs to the viewer looking at it, in one
// round trip — see @onandon/core/viewer/read for why it is one fn and not two.
export const fetchViewerEventState = createServerFn({ method: 'GET' })
  .validator((data: EventRef) => eventRefInputSchema.parse(data))
  .handler(({ data }): Promise<ViewerEventState> =>
    readViewerEventState(getSession, data),
  )
