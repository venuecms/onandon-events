import { requireSession } from '../auth/viewer.ts'
import { SubjectNotFoundError } from '../errors.ts'
import { lookupEvent } from '../events/lookup.ts'
import { isKnownVenue } from '../venues/presence.ts'
import { saveEvent, setVenueFollowed, unsaveEvent } from './curation.ts'
import type { ReadViewerSession } from '../auth/viewer.ts'
import type { FollowInput, SaveInput } from '@onandon/events-contracts'

export async function submitSave(
  getSession: ReadViewerSession,
  data: SaveInput,
): Promise<{ saved: boolean }> {
  const session = await requireSession(getSession, 'Sign in to save events')
  if (!data.saved) {
    // No existence gate: an event that aged out of the store must stay unsavable.
    await unsaveEvent(session, data.did, data.rkey)
    return { saved: false }
  }
  const event = await lookupEvent(data.did, data.rkey)
  if (!event) throw new SubjectNotFoundError('Event not found')
  await saveEvent(session, event.uri)
  return { saved: true }
}

export async function submitFollow(
  getSession: ReadViewerSession,
  data: FollowInput,
): Promise<{ following: boolean }> {
  const session = await requireSession(getSession, 'Sign in to follow venues')
  if (!data.following) {
    await setVenueFollowed(session, data.did, false)
    return { following: false }
  }
  // Without this gate any string could be written to the viewer's repo as a follow.
  if (!(await isKnownVenue(data.did))) {
    throw new SubjectNotFoundError('Venue not found')
  }
  await setVenueFollowed(session, data.did, true)
  return { following: true }
}
