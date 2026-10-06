import { createServerFn } from '@tanstack/react-start'
import {
  ACTIVITY_LIMIT,
  activityActorDids,
  activityPostUris,
  joinActivity,
} from '#/lib/activity/feed'
import { resolveScopedActivity } from '#/lib/activity/scope'
import { fetchActorProfiles } from '#/lib/venues/appview'
import { fetchPostStats } from '#/lib/posts/appview'
import { getSession } from '#/lib/auth/session'
import { isObject } from '#/lib/utils'
import { ensureFresh } from '#/lib/events/jetstream'
import { lookupEvent, toEventRef } from '#/lib/events/lookup'
import { dedupeByUri } from '#/lib/events/page'
import {
  loadEventsByDids,
  loadEventsByUris,
  loadSocialActivity,
} from '#/lib/events/store'
import { isKnownVenue } from '#/lib/venues/presence'
import { degradedActivity } from '#/lib/activity/types'
import type { ActivityPayload } from '#/lib/activity/types'
import {
  isEventSaved,
  isVenueFollowed,
  listSavedUris,
  saveEvent,
  setVenueFollowed,
  unsaveEvent,
} from './curation'
import { composeFeed, savedCandidateUris } from './feed'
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

export type ForYouPayload = {
  feed: FeedPayload
  activity: ActivityPayload
}

// The For You page needs the personal feed and the activity column from one
// loader. A single server fn reads the store once and walks the viewer's
// bookmarks once, instead of two fns independently paying both.
export const fetchForYou = createServerFn({ method: 'GET' }).handler(
  async (): Promise<ForYouPayload> => {
    // Session restore can pay a redis read plus an OAuth token refresh; the
    // public store reads don't depend on it, so they must not wait for it.
    const sessionPromise = getSession().catch(() => null)
    let session: Awaited<ReturnType<typeof getSession>> | null = null
    try {
      // ensureFresh first, on its own: the cold-start sweep is what populates
      // the activity log a fresh deploy would otherwise read as empty, and it
      // was the only reason this handler used to load the entire index up
      // front.
      await ensureFresh()
      const candidates = await loadSocialActivity()
      session = await sessionPromise
      // Scope resolution is shared with fetchActivity (VEN-869): the column
      // shows what people the viewer cares about are doing, network-wide
      // only when signed out. It owns the venue-follow walk — returned as
      // followedDids for the feed below — and degrades alone when the
      // Bluesky walk fails, so the feed column keeps its independence from
      // the third-party appview.
      const [savedUris, scoped] = await Promise.all([
        session ? listSavedUris(session) : [],
        resolveScopedActivity(session, candidates, ACTIVITY_LIMIT),
      ])
      const { followedDids, entries } = scoped
      const signedIn = session !== null
      const saved = new Set(savedUris)
      // Exactly the events these two columns can show, by point read: the
      // activity log's entries, the viewer's bookmarks, and the repos they
      // follow. composeFeed and joinActivity both narrow a candidate set, so
      // a targeted superset gives the same answer the whole index did — and
      // for a signed-out viewer that is just the activity entries, where the
      // old full load was pure waste.
      // Deduped because the two reads overlap by design — a saved event
      // published by a followed venue is in both — and composeFeed would
      // otherwise emit it as two feed cards.
      const [byUri, byRepo, actorProfiles, postStats] = await Promise.all([
        loadEventsByUris([
          ...entries.map((e) => e.uri),
          ...savedCandidateUris(savedUris),
        ]),
        loadEventsByDids(followedDids),
        // Actor identity and post counts for social entries; both resolve
        // what they can and never throw, so they ride the same gather.
        fetchActorProfiles(activityActorDids(entries)),
        fetchPostStats(activityPostUris(entries)),
      ])
      const events = dedupeByUri([...byUri, ...byRepo])
      return {
        feed: {
          signedIn,
          did: session?.did,
          items: signedIn ? composeFeed(events, savedUris, followedDids) : [],
          degraded: false,
        },
        activity: scoped.degraded
          ? // Friends unknown (the Bluesky walk failed): the column says so
            // instead of rendering quietly narrowed. entries is empty then,
            // so the gather above hydrated nothing for it.
            degradedActivity(signedIn)
          : {
              signedIn,
              items: joinActivity(
                entries,
                events,
                saved,
                actorProfiles,
                postStats,
              ),
              degraded: false,
            },
      }
    } catch {
      // A flaky viewer PDS (or store) must degrade the page, not crash the
      // route — the event page treats the same failures as non-fatal.
      session ??= await sessionPromise
      const signedIn = session !== null
      return {
        feed: { signedIn, did: session?.did, items: [], degraded: true },
        activity: degradedActivity(signedIn),
      }
    }
  },
)
