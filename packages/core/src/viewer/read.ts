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

// Everything on an event page that belongs to the viewer looking at it, in
// one round trip. Two server fns used to answer this (fetchViewerRsvp and
// fetchViewerCuration), which paid getSession twice — a KV read and, worst
// case, an OAuth token refresh under a distributed lock — for a single page.
export async function readViewerEventState(
  getSession: ReadViewerSession,
  data: EventRef,
): Promise<ViewerEventState> {
  // Independent lookups; getSession's worst case (token refresh under the
  // distributed lock) must not serialize ahead of a redis point lookup.
  const [session, event] = await Promise.all([
    getSession(),
    lookupEvent(data.did, data.rkey).catch(() => null),
  ])
  if (!session) return SIGNED_OUT_VIEWER_STATE
  // Both halves read the viewer's PDS and both are decoration on a public
  // page, so each degrades on its own: a collection scan that fails must
  // not also blank out the bookmark the other read resolved fine.
  const [rsvp, curation] = await Promise.all([
    // No event in the store means no subject URI to match RSVPs against,
    // so the answer is "unknown" rather than "none" — same as a failed
    // scan, which must not read as "this viewer hasn't RSVP'd".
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
    // No store lookup needed: bookmarks are matched by (did, rkey) and the
    // follow subject is the publishing repo's did, both already in the ref.
    Promise.all([
      isEventSaved(session, data.did, data.rkey),
      isVenueFollowed(session, data.did),
    ])
      .then(([saved, following]): ViewerCuration => ({
        saved,
        following,
        degraded: false,
      }))
      // Flagged, not silently defaulted: "not saved" and "we couldn't
      // find out" look identical in these flags, and only one of them is
      // safe to offer a Save button for. Logged too — the viewer only sees
      // an inert control, which says nothing about which read failed.
      .catch((error: unknown) => {
        console.warn('viewer curation read failed', error)
        return UNRESOLVED_CURATION
      }),
  ])
  return { signedIn: true, rsvp, curation }
}
