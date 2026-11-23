import { requireSession } from '../auth/viewer.ts'
import { SubjectNotFoundError } from '../errors.ts'
import { lookupEvent } from '../events/lookup.ts'
import { isKnownVenue } from '../venues/presence.ts'
import {
  saveEvent,
  setVenueFollowed,
  unsaveEvent,
} from './curation.ts'
import type { ReadViewerSession } from '../auth/viewer.ts'
import type { FollowInput, SaveInput } from '@onandon/contracts'

export async function submitSave(
  getSession: ReadViewerSession,
  data: SaveInput,
): Promise<{ saved: boolean }> {
  const session = await requireSession(getSession, 'Sign in to save events')
  if (!data.saved) {
    // No existence gate on unsave: the event may have aged out of the store,
    // and the bookmark must still be removable.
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
    // Unfollow stays ungated so a publisher that aged out can still be unfollowed.
    await setVenueFollowed(session, data.did, false)
    return { following: false }
  }
  // These are public endpoints: without this gate any string could be written
  // into the viewer's repo as a permanent follow record.
  if (!(await isKnownVenue(data.did))) {
    throw new SubjectNotFoundError('Venue not found')
  }
  await setVenueFollowed(session, data.did, true)
  return { following: true }
}
