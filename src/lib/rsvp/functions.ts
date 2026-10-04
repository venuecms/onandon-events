import { createServerFn } from '@tanstack/react-start'
import { getSession } from '#/lib/auth/session'
import { lookupEvent, toEventRef } from '#/lib/events/lookup'
import { setEventCid } from '#/lib/events/store'
import { toRsvpInput } from './input'
import { clearRsvp, findViewerRsvp, resolveSubject, setRsvp } from './rsvp'
import type { RsvpStatus, ViewerRsvpState } from './types'

export const fetchViewerRsvp = createServerFn({ method: 'GET' })
  .validator(toEventRef)
  .handler(async ({ data }): Promise<ViewerRsvpState> => {
    // Independent lookups; getSession's worst case (token refresh under the
    // distributed lock) must not serialize ahead of a redis point lookup.
    const [session, event] = await Promise.all([
      getSession(),
      lookupEvent(data.did, data.rkey).catch(() => null),
    ])
    if (!session) return { signedIn: false, status: null }
    try {
      if (!event) return { signedIn: true, status: null }
      const rsvp = await findViewerRsvp(session, event.uri)
      return {
        signedIn: true,
        status: rsvp?.status ?? null,
        rkey: rsvp?.rkey ?? null,
      }
    } catch {
      // The viewer's RSVP state is decoration on a public page; a failing
      // PDS must not take the event page down with it. `rkey` is omitted —
      // NOT null — because a failed scan is "unknown", and asserting "no
      // RSVP exists" here would make the next submit create a duplicate.
      return { signedIn: true, status: null }
    }
  })

export const submitRsvp = createServerFn({ method: 'POST' })
  .validator(toRsvpInput)
  .handler(
    async ({
      data,
    }): Promise<{ status: RsvpStatus | null; rkey?: string | null }> => {
      const [session, event] = await Promise.all([
        getSession(),
        lookupEvent(data.did, data.rkey),
      ])
      if (!session) throw new Error('Sign in to RSVP')
      if (!event) throw new Error('Event not found')
      if (data.status === null) {
        await clearRsvp(session, event.uri, data.knownRkey)
        return { status: null, rkey: null }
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
      return rsvp.rkey
        ? { status: rsvp.status, rkey: rsvp.rkey }
        : { status: rsvp.status }
    },
  )
