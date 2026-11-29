import { Agent } from '@atproto/api'
import { OAuthCallbackError } from '@atproto/oauth-client-node'
import type { OAuthSession } from '@atproto/oauth-client-node'
import { sanitizeReturnTo } from '@onandon/events-contracts/primitives'
import { APP_SESSION_TTL_SECONDS, createAppSession } from './app-session.ts'
import type { SessionUser } from './app-session.ts'
import { sessionCookie } from './cookie.ts'
import { getAuthKv, getOAuthClient } from './oauth.ts'
import { requestIsSecure } from './request.ts'
import type { AuthRequest } from './request.ts'
import { parseActorProfile } from '../venues/profile.ts'

async function sessionUserFor(
  oauthSession: OAuthSession,
): Promise<SessionUser> {
  const did = oauthSession.did
  try {
    const agent = new Agent(oauthSession)
    // Bounded: cosmetic, and on the login redirect's critical path.
    const profile = await agent.getProfile(
      { actor: did },
      { signal: AbortSignal.timeout(2000) },
    )
    const parsed = parseActorProfile(profile.data)
    return {
      did,
      handle: parsed?.handle ?? did,
      displayName: parsed?.displayName,
      avatarUrl: parsed?.avatar,
    }
  } catch (error) {
    console.warn('profile fetch after oauth callback failed', error)
    return { did, handle: did }
  }
}

export interface CallbackResult {
  location: string
  setCookie?: string
}

/** Never throws: every failure redirects to /login carrying the original destination. */
export async function completeOAuthCallback(
  request: AuthRequest,
): Promise<CallbackResult> {
  const params = new URL(request.url).searchParams
  // Outside the try, so a failure after callback() still knows the destination.
  let appState: string | null = null
  try {
    const { session, state } = await getOAuthClient().callback(params)
    appState = state
    const user = await sessionUserFor(session)
    const sid = await createAppSession(getAuthKv(), user)
    return {
      // Re-sanitized: the state came back from the network.
      location: sanitizeReturnTo(state) ?? '/',
      setCookie: sessionCookie(sid, {
        secure: requestIsSecure(request),
        maxAgeSeconds: APP_SESSION_TTL_SECONDS,
      }),
    }
  } catch (error) {
    console.error('oauth callback failed', error)
    const returnTo = sanitizeReturnTo(
      appState ??
        (error instanceof OAuthCallbackError ? error.state : undefined),
    )
    return {
      location:
        returnTo === undefined
          ? '/login?error=oauth'
          : `/login?error=oauth&returnTo=${encodeURIComponent(returnTo)}`,
    }
  }
}
