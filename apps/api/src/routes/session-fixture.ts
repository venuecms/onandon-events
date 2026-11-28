import { vi } from 'vitest'
import { createApp } from '../app.ts'
import type { AtprotoSession } from '@onandon/events-core/atproto/session'
import type { SessionUser } from '@onandon/events-core/auth/app-session'
import type { SessionReaders } from '../middleware/session.ts'

// A viewer without a redis or a PDS behind it. The routes under test reach the
// session only through the middleware, so standing in for its two readers is
// enough to drive the whole surface signed in, signed out, or with the session
// store down.

export const VIEWER_DID = 'did:plc:viewer'

export const VIEWER = {
  did: VIEWER_DID,
  putRecord: vi.fn(),
} as unknown as AtprotoSession

export const VIEWER_USER: SessionUser = {
  did: VIEWER_DID,
  handle: 'viewer.example',
}

export function signedIn(): SessionReaders {
  return {
    readSession: async () => ({ value: VIEWER }),
    readAppSessionUser: async () => VIEWER_USER,
  }
}

export function signedOut(): SessionReaders {
  return {
    readSession: async () => ({ value: null }),
    readAppSessionUser: async () => null,
  }
}

/** The session store itself is unreachable, which is not the same as signed out. */
export function sessionDown(): SessionReaders {
  const fail = () => {
    throw new Error('redis unreachable')
  }
  return { readSession: fail, readAppSessionUser: fail }
}

export function appWith(readers: SessionReaders = signedIn()) {
  return createApp({ session: readers })
}

/**
 * The cookie is what makes a request cookie-bearing for CSRF, and the Origin
 * is what makes it one this deployment trusts — the service's own, so these
 * cases do not depend on what `WEB_ORIGINS` happens to hold. Without both,
 * every unsafe method here is rejected before it reaches a handler.
 */
export function post(path: string, body: unknown): Request {
  return new Request(`http://api.test${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'http://api.test',
      cookie: 'atoll_sid=sid',
    },
    body: JSON.stringify(body),
  })
}

export function get(path: string): Request {
  return new Request(`http://api.test${path}`, {
    headers: { cookie: 'atoll_sid=sid' },
  })
}

/** An unsafe method with no body, which CSRF judges exactly as it does a post. */
export function del(path: string): Request {
  return new Request(`http://api.test${path}`, {
    method: 'DELETE',
    headers: { origin: 'http://api.test', cookie: 'atoll_sid=sid' },
  })
}
