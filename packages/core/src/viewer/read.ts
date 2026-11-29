import { isEventSaved, isVenueFollowed } from '../curation/curation.ts'
import { lookupEvent } from '../events/lookup.ts'
import { findViewerRsvp } from '../rsvp/rsvp.ts'
import {
  SIGNED_OUT_VIEWER_STATE,
  UNRESOLVED_CURATION,
  UNRESOLVED_RSVP,
} from './state.ts'
import type { ReadViewerSession } from '../auth/viewer.ts'
import type {
  EventRef,
  ViewerCuration,
  ViewerEventState,
  ViewerRsvpSelection,
} from '@onandon/events-contracts'

export async function readViewerEventState(
  getSession: ReadViewerSession,
  data: EventRef,
): Promise<ViewerEventState> {
  const [session, event] = await Promise.all([
    getSession(),
    lookupEvent(data.did, data.rkey).catch(() => null),
  ])
  if (!session) return SIGNED_OUT_VIEWER_STATE
  // Each half degrades on its own: one failed read must not blank the other.
  const [rsvp, curation] = await Promise.all([
    // No stored event means "unknown", never "hasn't RSVP'd".
    event
      ? findViewerRsvp(session, event.uri)
          .then((found): ViewerRsvpSelection => ({
            status: found?.status ?? null,
            rkey: found?.rkey ?? null,
            degraded: false,
          }))
          .catch((error: unknown) => {
            console.warn('viewer rsvp read failed', error)
            return UNRESOLVED_RSVP
          })
      : UNRESOLVED_RSVP,
    Promise.all([
      isEventSaved(session, data.did, data.rkey),
      isVenueFollowed(session, data.did),
    ])
      .then(([saved, following]): ViewerCuration => ({
        saved,
        following,
        degraded: false,
      }))
      .catch((error: unknown) => {
        console.warn('viewer curation read failed', error)
        return UNRESOLVED_CURATION
      }),
  ])
  return { signedIn: true, rsvp, curation }
}
