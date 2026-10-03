import { createServerFn } from '@tanstack/react-start'
import { getSession } from '#/lib/auth/session'
import { isObject } from '#/lib/events/backfill'
import { lookupEvent, toEventRef } from '#/lib/events/functions'
import { clearRsvp, findViewerRsvp, resolveSubject, setRsvp } from './rsvp'
import { RSVP_STATUSES } from './types'
import type { RsvpStatus, ViewerRsvpState } from './types'

export type RsvpInput = {
  did: string
  rkey: string
  status: RsvpStatus | null
}

// `status: null` clears the viewer's RSVP. Unlike the liberal read-path
// parse, write input must be one of our own bare tokens — a foreign
// namespace ref must not be silently rewritten as a community token.
export function toRsvpInput(data: unknown): RsvpInput {
  if (!isObject(data)) throw new Error('invalid rsvp input')
  const did = typeof data.did === 'string' ? data.did.trim() : ''
  const rkey = typeof data.rkey === 'string' ? data.rkey.trim() : ''
  if (!did || !rkey) throw new Error('did and rkey are required')
  if (data.status === null || data.status === undefined) {
    return { did, rkey, status: null }
  }
  const status = data.status
  if (
    typeof status !== 'string' ||
    !(RSVP_STATUSES as readonly string[]).includes(status)
  ) {
    throw new Error('invalid rsvp status')
  }
  return { did, rkey, status: status as RsvpStatus }
}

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
