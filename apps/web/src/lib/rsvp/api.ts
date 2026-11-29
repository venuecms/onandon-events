import { api } from '#/lib/api/client'
import type { RsvpInput, ViewerRsvpSelection } from '@onandon/events-contracts'

// Reading the viewer's RSVP lives in fetchViewerEventState.
export function submitRsvp(input: RsvpInput): Promise<ViewerRsvpSelection> {
  return api().rsvp.submit(input)
}
