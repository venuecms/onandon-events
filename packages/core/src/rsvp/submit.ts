import { SignInRequiredError, SubjectNotFoundError } from '../errors.ts'
import { awaitWithBudget } from '../events/jetstream.ts'
import { lookupEvent } from '../events/lookup.ts'
import { setEventCid } from '../events/store.ts'
import { clearRsvp, resolveSubject, setRsvp } from './rsvp.ts'
import type { ReadViewerSession } from '../auth/viewer.ts'
import type { RsvpInput, ViewerRsvpSelection } from '@onandon/events-contracts'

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
  // Best-effort cache of the recovered cid; must not fail the RSVP.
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
  // Budgeted so a wedged database can't stall an RSVP already on the PDS.
  if (cidWriteBack) await awaitWithBudget(cidWriteBack, 3_000)
  // An empty rkey (malformed create response) is omitted, so the next submit rescans.
  return rsvp.rkey
    ? { status: rsvp.status, rkey: rsvp.rkey, degraded: false }
    : { status: rsvp.status, degraded: false }
}
