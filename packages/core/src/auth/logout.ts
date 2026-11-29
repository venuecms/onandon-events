import { deleteAppSession, getAppSession } from './app-session.ts'
import { clearSessionCookie } from './cookie.ts'
import { getAuthKv, getOAuthClient } from './oauth.ts'
import { createSessionStore } from './oauth-stores.ts'
import { requestIsSecure, sessionIdFrom } from './request.ts'
import type { AuthRequest } from './request.ts'

const REVOKE_TIMEOUT_MS = 2000

export interface LogoutResult {
  setCookie: string
}

/** The cookie is unconditional, so the caller must apply it on the error path too. */
export async function logout(request: AuthRequest): Promise<LogoutResult> {
  const sid = sessionIdFrom(request)
  try {
    if (sid) {
      const kv = getAuthKv()
      // Sequential: a DEL racing the GET would skip upstream revocation.
      const user = await getAppSession(kv, sid)
      await deleteAppSession(kv, sid)
      if (user) {
        // Bounded so a slow PDS can't stall sign-out. The timer must be cleared or
        // the event loop stays busy for the full timeout.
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
