import { createMiddleware } from 'hono/factory'
import {
  getAppSessionUser,
  getSession,
} from '@onandon/events-core/auth/session'
import type { AtprotoSession } from '@onandon/events-core/atproto/session'
import type { SessionUser } from '@onandon/events-core/auth/app-session'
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
 * Lazy. Anonymous and a failing session store both read as null (the failure is logged). Core's
 * Set-Cookie is applied after the handler, so a request that never read the session writes none.
 */
export function sessionMiddleware(readers: SessionReaders = DEFAULT_READERS) {
  return createMiddleware<ApiEnv>(async (c, next) => {
    let read = false
    let setCookie: string | undefined
    let viewer: Promise<AtprotoSession | null> | undefined
    let user: Promise<SessionUser | null> | undefined

    c.set('sessionRead', () => read)

    // One restore shared by both readers.
    const restore = () => {
      read = true
      // Inside a promise so a synchronous throw still reaches the `.catch` below.
      viewer ??= (async () => readers.readSession(c.req.raw))().then(
        (result) => {
          if (result.setCookie) setCookie = result.setCookie
          return result.value
        },
      )
      return viewer
    }

    c.set('viewerOrThrow', restore)

    c.set('viewer', () =>
      restore().catch((error: unknown) => {
        console.error('session lookup failed', error)
        return null
      }),
    )

    c.set('viewerUser', () => {
      read = true
      user ??= (async () => readers.readAppSessionUser(c.req.raw))().catch(
        (error: unknown) => {
          console.error('app session lookup failed', error)
          return null
        },
      )
      return user
    })

    await next()

    // Settled first so the teardown cookie from an unawaited `viewer()` is not dropped; the catch keeps a lookup
    // only `viewerOrThrow` touched from becoming an unhandled rejection.
    await viewer?.catch(() => undefined)
    await user

    if (setCookie) c.res.headers.append('set-cookie', setCookie)
  })
}
