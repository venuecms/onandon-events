import { createServerFn } from '@tanstack/react-start'
import { submitRsvp as writeRsvp } from '@onandon-events/core/rsvp/submit'
import { getSession } from '#/lib/auth/session'
import { toRsvpInput } from './input'
import type { ViewerRsvpSelection } from '#/lib/viewer/types'

// Reading the viewer's RSVP lives in fetchViewerEventState: it shares a
// session restore with the curation read, and the event page fetches both off
// the navigation's critical path (VEN-861).

export const submitRsvp = createServerFn({ method: 'POST' })
  .validator(toRsvpInput)
  .handler(({ data }): Promise<ViewerRsvpSelection> =>
    writeRsvp(getSession, data),
  )
