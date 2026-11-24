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
    // Bounded: this sits on the login redirect's critical path and only
    // feeds header chrome — a slow app view must not stall sign-in.
    const profile = await agent.getProfile(
      { actor: did },
      { signal: AbortSignal.timeout(2000) },
    )
    // Same validation every other untrusted profile goes through: the
    // avatar is rendered as an <img src> so it gets the safeHref gate, and
    // the appview's `handle.invalid` sentinel degrades to the DID.
    const parsed = parseActorProfile(profile.data)
    return {
      did,
      handle: parsed?.handle ?? did,
      displayName: parsed?.displayName,
      avatarUrl: parsed?.avatar,
    }
  } catch (error) {
    // Profile fetch is cosmetic — a signed-in session must not fail on it.
    console.warn('profile fetch after oauth callback failed', error)
    return { did, handle: did }
  }
}

export interface CallbackResult {
  /** Where the 302 sends the browser. */
  location: string
  /** The session cookie, on the paths that established one. */
  setCookie?: string
}

/**
 * Finish the atproto OAuth flow for the authorization server's redirect back
 * to us: trade the code for a session, mint the app session, and say where the
 * browser goes next.
 *
 * Never throws. Every failure is a redirect to /login carrying the destination
 * the sign-in started with, because a viewer stranded on a blank callback URL
 * has no way back into the flow.
 */
export async function completeOAuthCallback(
  request: AuthRequest,
): Promise<CallbackResult> {
  const params = new URL(request.url).searchParams
  // Held outside the try: once callback() has resolved, a failure in the
  // steps after it (profile fetch, session KV write) must still know where
  // the sign-in wanted to land.
  let appState: string | null = null
  try {
    const { session, state } = await getOAuthClient().callback(params)
    appState = state
    const user = await sessionUserFor(session)
    const sid = await createAppSession(getAuthKv(), user)
    return {
      // The state parameter carries the sanitized returnTo the login started
      // with; it comes back from the network, so it is re-sanitized before
      // becoming a redirect target.
      location: sanitizeReturnTo(state) ?? '/',
      setCookie: sessionCookie(sid, {
        secure: requestIsSecure(request),
        maxAgeSeconds: APP_SESSION_TTL_SECONDS,
      }),
    }
  } catch (error) {
    console.error('oauth callback failed', error)
    // A transient failure must not strand the viewer: callback() either
    // resolved (appState above) or threaded the stored appState into its
    // error, so the retry offered on /login can still carry the original
    // destination.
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
