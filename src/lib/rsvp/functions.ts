import { createServerFn } from '@tanstack/react-start'
import { getSession } from '#/lib/auth/session'
import { lookupEvent, toEventRef } from '#/lib/events/lookup'
import { toRsvpInput } from './input'
import { clearRsvp, findViewerRsvp, resolveSubject, setRsvp } from './rsvp'
import type { RsvpStatus, ViewerRsvpState } from './types'

export const fetchViewerRsvp = createServerFn({ method: 'GET' })
  .validator(toEventRef)
  .handler(async ({ data }): Promise<ViewerRsvpState> => {
    const session = await getSession()
    if (!session) return { signedIn: false, status: null }
    try {
      const event = await lookupEvent(data.did, data.rkey)
      if (!event) return { signedIn: true, status: null }
      const rsvp = await findViewerRsvp(session, event.uri)
      return { signedIn: true, status: rsvp?.status ?? null }
    } catch {
      // The viewer's RSVP state is decoration on a public page; a failing
      // PDS must not take the event page down with it.
      return { signedIn: true, status: null }
    }
  })

export const submitRsvp = createServerFn({ method: 'POST' })
  .validator(toRsvpInput)
  .handler(async ({ data }): Promise<{ status: RsvpStatus | null }> => {
    const session = await getSession()
    if (!session) throw new Error('Sign in to RSVP')
    const event = await lookupEvent(data.did, data.rkey)
    if (!event) throw new Error('Event not found')
    if (data.status === null) {
      await clearRsvp(session, event.uri)
      return { status: null }
    }
    const subject = await resolveSubject(event)
    if (!subject) throw new Error('Could not resolve the event record')
    const rsvp = await setRsvp(session, subject, data.status)
    return { status: rsvp.status }
  })
