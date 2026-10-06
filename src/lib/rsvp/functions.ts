import { createServerFn } from '@tanstack/react-start'
import { getSession } from '#/lib/auth/session'
import { lookupEvent } from '#/lib/events/lookup'
import { setEventCid } from '#/lib/events/store'
import { toRsvpInput } from './input'
import { clearRsvp, resolveSubject, setRsvp } from './rsvp'
import type { ViewerRsvpSelection } from '#/lib/viewer/types'

// Reading the viewer's RSVP lives in fetchViewerEventState: it shares a
// session restore with the curation read, and the event page fetches both
// off the navigation's critical path (VEN-861).

export const submitRsvp = createServerFn({ method: 'POST' })
  .validator(toRsvpInput)
  .handler(async ({ data }): Promise<ViewerRsvpSelection> => {
    const [session, event] = await Promise.all([
      getSession(),
      lookupEvent(data.did, data.rkey),
    ])
    if (!session) throw new Error('Sign in to RSVP')
    if (!event) throw new Error('Event not found')
    if (data.status === null) {
      await clearRsvp(session, event.uri, data.knownRkey)
      return { status: null, rkey: null, degraded: false }
    }
    const subject = await resolveSubject(event)
    if (!subject) throw new Error('Could not resolve the event record')
    // resolveSubject went to the owning PDS for this cid; write it back
    // so the next RSVP (or anyone else's) skips that round trip. Pure
    // optimization — it runs alongside the user-visible PDS write and
    // the RSVP must not fail on it.
    const cidWriteBack = event.cid
      ? null
      : setEventCid(event.uri, subject.cid).catch((error) =>
          console.warn('persisting recovered event cid failed', error),
        )
    const rsvp = await setRsvp(
      session,
      subject,
      data.status,
      new Date(),
      data.knownRkey,
    )
    // Awaited so the write isn't abandoned on serverless freeze.
    if (cidWriteBack) await cidWriteBack
    // rkeyFromUri degrades to '' on a malformed create response; report
    // that as "unknown" (omitted) so the next submit rescans instead of
    // trusting a false "no record exists".
    // `degraded: false` either way: a confirmed write is an answer about
    // the viewer's RSVP even when the response didn't name the record.
    return rsvp.rkey
      ? { status: rsvp.status, rkey: rsvp.rkey, degraded: false }
      : { status: rsvp.status, degraded: false }
  })
