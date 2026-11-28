import { api } from '#/lib/api/client'
import type { RsvpInput, ViewerRsvpSelection } from '@onandon/events-contracts'

// Reading the viewer's RSVP lives in fetchViewerEventState: it shares a
// session restore with the curation read, and the event page fetches both off
// the navigation's critical path (VEN-861).
export function submitRsvp(input: RsvpInput): Promise<ViewerRsvpSelection> {
  return api().rsvp.submit(input)
}
