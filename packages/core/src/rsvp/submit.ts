import { SignInRequiredError, SubjectNotFoundError } from '../errors.ts'
import { awaitWithBudget } from '../events/jetstream.ts'
import { lookupEvent } from '../events/lookup.ts'
import { setEventCid } from '../events/store.ts'
import { clearRsvp, resolveSubject, setRsvp } from './rsvp.ts'
import type { ReadViewerSession } from '../auth/viewer.ts'
import type { RsvpInput, ViewerRsvpSelection } from '@onandon/events-contracts'

// Reading the viewer's RSVP lives in readViewerEventState: it shares a session
// restore with the curation read, and the event page fetches both off the
// navigation's critical path (VEN-861).

export async function submitRsvp(
  getSession: ReadViewerSession,
  data: RsvpInput,
): Promise<ViewerRsvpSelection> {
  const [session, event] = await Promise.all([
    getSession(),
    lookupEvent(data.did, data.rkey),
  ])
  if (!session) throw new SignInRequiredError('Sign in to RSVP')
  if (!event) throw new SubjectNotFoundError('Event not found')
  if (data.status === null) {
    await clearRsvp(session, event.uri, data.knownRkey)
    return { status: null, rkey: null, degraded: false }
  }
  const subject = await resolveSubject(event)
  if (!subject)
    throw new SubjectNotFoundError('Could not resolve the event record')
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
  // Awaited so the write isn't abandoned on serverless freeze — but only
  // within a budget: the write-back now carries a Postgres mirror leg
  // (VEN-972), and a wedged database must not stall an RSVP that already
  // landed on the user's PDS. An abandoned write-back is re-recovered from
  // the owning PDS the next time an RSVP needs this event's cid.
  if (cidWriteBack) await awaitWithBudget(cidWriteBack, 3_000)
  // rkeyFromUri degrades to '' on a malformed create response; report
  // that as "unknown" (omitted) so the next submit rescans instead of
  // trusting a false "no record exists".
  // `degraded: false` either way: a confirmed write is an answer about
  // the viewer's RSVP even when the response didn't name the record.
  return rsvp.rkey
    ? { status: rsvp.status, rkey: rsvp.rkey, degraded: false }
    : { status: rsvp.status, degraded: false }
}
