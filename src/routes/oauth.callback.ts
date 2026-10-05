import { createFileRoute } from '@tanstack/react-router'
import { Agent } from '@atproto/api'
import { OAuthCallbackError } from '@atproto/oauth-client-node'
import type { OAuthSession } from '@atproto/oauth-client-node'
import {
  APP_SESSION_TTL_SECONDS,
  createAppSession,
} from '#/lib/auth/app-session'
import type { SessionUser } from '#/lib/auth/app-session'
import { sessionCookie } from '#/lib/auth/cookie'
import { getAuthKv, getOAuthClient, isSecureContext } from '#/lib/auth/oauth'
import { sanitizeReturnTo } from '#/lib/auth/return-to'
import { parseActorProfile } from '#/lib/venues/profile'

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

export const Route = createFileRoute('/oauth/callback')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const requestUrl = new URL(request.url)
        // Held outside the try: once callback() has resolved, a failure in
        // the steps after it (profile fetch, session KV write) must still
        // know where the sign-in wanted to land.
        let appState: string | null = null
        try {
          const { session, state } = await getOAuthClient().callback(
            requestUrl.searchParams,
          )
          appState = state
          const user = await sessionUserFor(session)
          const sid = await createAppSession(getAuthKv(), user)
          return new Response(null, {
            status: 302,
            headers: {
              // The state parameter carries the sanitized returnTo the login
              // started with; it comes back from the network, so it is
              // re-sanitized before becoming a redirect target.
              Location: sanitizeReturnTo(state) ?? '/',
              'Set-Cookie': sessionCookie(sid, {
                secure: isSecureContext(requestUrl),
                maxAgeSeconds: APP_SESSION_TTL_SECONDS,
              }),
            },
          })
        } catch (error) {
          console.error('oauth callback failed', error)
          // A transient failure must not strand the viewer: callback()
          // either resolved (appState above) or threaded the stored
          // appState into its error, so the retry offered on /login can
          // still carry the original destination.
          const returnTo = sanitizeReturnTo(
            appState ??
              (error instanceof OAuthCallbackError ? error.state : undefined),
          )
          const location =
            returnTo === undefined
              ? '/login?error=oauth'
              : `/login?error=oauth&returnTo=${encodeURIComponent(returnTo)}`
          return new Response(null, {
            status: 302,
            headers: { Location: location },
          })
        }
      },
    },
  },
})
