import '@tanstack/react-start/server-only'
import { getRequest } from '@tanstack/react-start/server'
import * as core from '@onandon/events-core/auth/session'
import { applySetCookie } from '#/lib/http/cookies'
import type { SessionUser } from '@onandon/events-contracts'
import type { AtprotoSession } from '@onandon/events-core/atproto/session'

// The TanStack half of the session read: core takes the request in and hands
// back the cookie it owes the response, and this is what fetches the one and
// applies the other. Keeping the no-argument signatures means every server fn
// that asks who the viewer is reads exactly as it did before the move.

// The record-writing seam, re-exported so `#/lib/auth/session` keeps answering
// for the types the features built on it already import.
export * from '@onandon/events-core/atproto/session'

export async function getSession(): Promise<AtprotoSession | null> {
  const { value, setCookie } = await core.getSession(getRequest())
  applySetCookie(setCookie)
  return value
}

export function getAppSessionUser(): Promise<SessionUser | null> {
  return core.getAppSessionUser(getRequest())
}
