import { createFileRoute } from '@tanstack/react-router'
import { Agent } from '@atproto/api'
import type { OAuthSession } from '@atproto/oauth-client-node'
import {
  APP_SESSION_TTL_SECONDS,
  createAppSession,
} from '#/lib/auth/app-session'
import type { SessionUser } from '#/lib/auth/app-session'
import { sessionCookie } from '#/lib/auth/cookie'
import { getAuthKv, getOAuthClient, isSecureContext } from '#/lib/auth/oauth'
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
        try {
          const { session } = await getOAuthClient().callback(
            requestUrl.searchParams,
          )
          const user = await sessionUserFor(session)
          const sid = await createAppSession(getAuthKv(), user)
          return new Response(null, {
            status: 302,
            headers: {
              Location: '/',
              'Set-Cookie': sessionCookie(sid, {
                secure: isSecureContext(requestUrl),
                maxAgeSeconds: APP_SESSION_TTL_SECONDS,
              }),
            },
          })
        } catch (error) {
          console.error('oauth callback failed', error)
          return new Response(null, {
            status: 302,
            headers: { Location: '/login?error=oauth' },
          })
        }
      },
    },
  },
})
