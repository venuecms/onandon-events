import { deleteAppSession, getAppSession } from './app-session.ts'
import { clearSessionCookie } from './cookie.ts'
import { getAuthKv, getOAuthClient } from './oauth.ts'
import { createSessionStore } from './oauth-stores.ts'
import { requestIsSecure, sessionIdFrom } from './request.ts'
import type { AuthRequest } from './request.ts'

const REVOKE_TIMEOUT_MS = 2000

export interface LogoutResult {
  /** Clears `atoll_sid`. Emitted whatever happened above it. */
  setCookie: string
}

/**
 * Sign the viewer out: drop the app session, revoke the grant upstream, and
 * hand back the cookie that ends it in the browser.
 *
 * The cookie is unconditional — whatever happens to the session store, the
 * viewer is signed out from their point of view — so the caller must apply it
 * on the error path too, which is why it is the return value rather than
 * something this function tries to write itself.
 */
export async function logout(request: AuthRequest): Promise<LogoutResult> {
  const sid = sessionIdFrom(request)
  try {
    if (sid) {
      const kv = getAuthKv()
      // Sequential on purpose: if DEL raced ahead of GET the user would come
      // back null and upstream revocation would be skipped.
      const user = await getAppSession(kv, sid)
      await deleteAppSession(kv, sid)
      if (user) {
        // Best-effort upstream revocation, bounded so a slow PDS can't stall
        // sign-out. revoke() deletes the stored tokens itself in a finally;
        // the del below is the backstop for the timeout path. The timer must
        // be cleared or the won race leaves the lambda's event loop busy for
        // the full 2s on every sign-out.
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          await Promise.race([
            getOAuthClient()
              .revoke(user.did)
              .catch((error) =>
                console.warn('oauth session revoke failed', error),
              ),
            new Promise((resolve) => {
              timer = setTimeout(resolve, REVOKE_TIMEOUT_MS)
            }),
          ])
        } finally {
          clearTimeout(timer)
        }
        try {
          await createSessionStore(kv).del(user.did)
        } catch (error) {
          console.warn('oauth session cleanup failed', error)
        }
      }
    }
  } catch (error) {
    console.error('logout cleanup failed', error)
  }
  return { setCookie: clearSessionCookie({ secure: requestIsSecure(request) }) }
}
