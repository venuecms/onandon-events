import { createServerFn } from '@tanstack/react-start'
import { getSession } from '#/lib/auth/session'
import { isObject } from '#/lib/utils'
import { getAllEvents } from '#/lib/events/jetstream'
import { lookupEvent, toEventRef } from '#/lib/events/lookup'
import { isKnownVenue } from '#/lib/venues/presence'
import {
  isEventSaved,
  isVenueFollowed,
  listFollowedDids,
  listSavedUris,
  saveEvent,
  setVenueFollowed,
  unsaveEvent,
} from './curation'
import { composeFeed } from './feed'
import type { FeedEvent } from './feed'
import type { ViewerCurationState } from './types'

export type SaveInput = { did: string; rkey: string; saved: boolean }
export type FollowInput = { did: string; following: boolean }

export function toSaveInput(data: unknown): SaveInput {
  if (!isObject(data)) throw new Error('invalid save input')
  const did = typeof data.did === 'string' ? data.did.trim() : ''
  const rkey = typeof data.rkey === 'string' ? data.rkey.trim() : ''
  if (!did || !rkey) throw new Error('did and rkey are required')
  if (typeof data.saved !== 'boolean') throw new Error('saved must be boolean')
  return { did, rkey, saved: data.saved }
}

export function toFollowInput(data: unknown): FollowInput {
  if (!isObject(data)) throw new Error('invalid follow input')
  const did = typeof data.did === 'string' ? data.did.trim() : ''
  if (!did) throw new Error('did is required')
  if (typeof data.following !== 'boolean') {
    throw new Error('following must be boolean')
  }
  return { did, following: data.following }
}

export const fetchViewerCuration = createServerFn({ method: 'GET' })
  .validator(toEventRef)
  .handler(async ({ data }): Promise<ViewerCurationState> => {
    const session = await getSession()
    if (!session) return { signedIn: false, saved: false, following: false }
    try {
      // No store lookup: bookmarks are matched by (did, rkey) and the follow
      // subject is the publishing repo's did, both already in the ref.
      const [saved, following] = await Promise.all([
        isEventSaved(session, data.did, data.rkey),
        isVenueFollowed(session, data.did),
      ])
      return { signedIn: true, saved, following }
    } catch {
      // Curation state is decoration on a public page; a failing PDS must
      // not take the event page down with it.
      return { signedIn: true, saved: false, following: false }
    }
  })

export const submitSave = createServerFn({ method: 'POST' })
  .validator(toSaveInput)
  .handler(async ({ data }): Promise<{ saved: boolean }> => {
    const session = await getSession()
    if (!session) throw new Error('Sign in to save events')
    if (!data.saved) {
      // No existence gate on unsave: the event may have aged out of the
      // store, and the bookmark must still be removable.
      await unsaveEvent(session, data.did, data.rkey)
      return { saved: false }
    }
    const event = await lookupEvent(data.did, data.rkey)
    if (!event) throw new Error('Event not found')
    await saveEvent(session, event.uri)
    return { saved: true }
  })

export const submitFollow = createServerFn({ method: 'POST' })
  .validator(toFollowInput)
  .handler(async ({ data }): Promise<{ following: boolean }> => {
    const session = await getSession()
    if (!session) throw new Error('Sign in to follow venues')
    if (!data.following) {
      // Unfollow stays ungated so a publisher that aged out of the store can
      // still be unfollowed.
      await setVenueFollowed(session, data.did, false)
      return { following: false }
    }
    // Server fns are public endpoints: without this gate any string could be
    // written into the viewer's repo as a permanent follow record. The
    // shared predicate keeps followability and venue-page existence from
    // ever diverging (VEN-833): a claimed presence counts before the first
    // event lands.
    if (!(await isKnownVenue(data.did))) {
      throw new Error('Venue not found')
    }
    await setVenueFollowed(session, data.did, true)
    return { following: true }
  })

export type FeedPayload = {
  signedIn: boolean
  // Viewer DID, for building the public /api/calendar.ics subscription URL.
  did?: string
  items: FeedEvent[]
  degraded: boolean
}

export const fetchYourFeed = createServerFn({ method: 'GET' }).handler(
  async (): Promise<FeedPayload> => {
    const session = await getSession()
    if (!session) return { signedIn: false, items: [], degraded: false }
    try {
      const [events, savedUris, followedDids] = await Promise.all([
        getAllEvents(),
        listSavedUris(session),
        listFollowedDids(session),
      ])
      return {
        signedIn: true,
        did: session.did,
        items: composeFeed(events, savedUris, followedDids),
        degraded: false,
      }
    } catch {
      // A flaky viewer PDS (or store) must degrade the feed, not crash the
      // route — the event page treats the same failures as non-fatal.
      return { signedIn: true, did: session.did, items: [], degraded: true }
    }
  },
)
