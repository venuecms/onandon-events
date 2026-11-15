import { createMiddleware } from 'hono/factory'
import { getAppSessionUser, getSession } from '@atoll/core/auth/session'
import type { AtprotoSession } from '@atoll/core/atproto/session'
import type { SessionUser } from '@atoll/core/auth/app-session'
import type { ApiEnv } from '../types.ts'

export interface SessionReaders {
  readSession: typeof getSession
  readAppSessionUser: typeof getAppSessionUser
}

const DEFAULT_READERS: SessionReaders = {
  readSession: getSession,
  readAppSessionUser: getAppSessionUser,
}

/**
 * Puts the viewer on `c.var`, lazily.
 *
 * Anonymous is a value, never a throw: a public read runs the same code path
 * as a signed-in one and gets null. A failure inside the session store is also
 * null — the viewer reads as signed out until it recovers, rather than every
 * page 500ing — and is logged, since it is otherwise invisible.
 *
 * Core hands back the `Set-Cookie` it owes (the teardown that clears
 * `atoll_sid` when the atproto grant is provably gone); it is applied after
 * the handler, so a request that never read the session never writes one.
 */
export function sessionMiddleware(readers: SessionReaders = DEFAULT_READERS) {
  return createMiddleware<ApiEnv>(async (c, next) => {
    let read = false
    let setCookie: string | undefined
    let viewer: Promise<AtprotoSession | null> | undefined
    let user: Promise<SessionUser | null> | undefined

    c.set('sessionRead', () => read)

    c.set('viewer', () => {
      read = true
      viewer ??= readers
        .readSession(c.req.raw)
        .then((result) => {
          if (result.setCookie) setCookie = result.setCookie
          return result.value
        })
        .catch((error: unknown) => {
          console.error('session lookup failed', error)
          return null
        })
      return viewer
    })

    c.set('viewerUser', () => {
      read = true
      user ??= readers.readAppSessionUser(c.req.raw).catch((error: unknown) => {
        console.error('app session lookup failed', error)
        return null
      })
      return user
    })

    await next()

    // Settled first: a handler that calls `viewer()` without awaiting it — to
    // start the lookup beside another read, or by forgetting — would otherwise
    // have the teardown cookie assigned after this line and dropped, leaving
    // the browser re-presenting a sid that no longer resolves. Both promises
    // already swallow their own failure.
    await viewer
    await user

    if (setCookie) c.res.headers.append('set-cookie', setCookie)
  })
}
