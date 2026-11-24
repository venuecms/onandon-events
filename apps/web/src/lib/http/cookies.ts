import '@tanstack/react-start/server-only'
import { setResponseHeader } from '@tanstack/react-start/server'

/**
 * Put a `Set-Cookie` that `@onandon/events-core/auth` handed back onto the response.
 *
 * One place rather than at each of the three call sites, because the thing to
 * get wrong is not the header — it is forgetting that an operation emitted one
 * at all, which reads as a sign-out that silently does not stick.
 */
export function applySetCookie(cookie: string | undefined): void {
  if (cookie === undefined) return
  setResponseHeader('Set-Cookie', cookie)
}
