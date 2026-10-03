import { isObject } from '#/lib/utils'
import { RSVP_STATUSES } from './types'
import type { RsvpStatus } from './types'

// Client-safe RSVP input normalization. Kept out of ./functions.ts because
// plain exports survive the createServerFn client compilation and would pin
// that module's server-only imports into the browser bundle (VEN-841).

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
