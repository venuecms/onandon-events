import '@tanstack/react-start/server-only'
import { Agent } from '@atproto/api'
import { isExpectedSessionError } from '@atproto/oauth-client-node'
import {
  getCookie,
  getRequestUrl,
  setResponseHeader,
} from '@tanstack/react-start/server'
import { deleteAppSession, getAppSession } from '#/lib/auth/app-session'
import type { SessionUser } from '#/lib/auth/app-session'
import { clearSessionCookie, SESSION_COOKIE_NAME } from '#/lib/auth/cookie'
import { getAuthKv, getOAuthClient, isSecureContext } from '#/lib/auth/oauth'
import { atprotoSessionFromRepo } from '@atoll/core/atproto/session'
import type { AtprotoSession, RepoClient } from '@atoll/core/atproto/session'

// The seam itself moved to core (VEN-1108), where the record writers that
// depend on it now live. Re-exported so the many `#/lib/auth/session` imports
// of these types keep resolving; what stays here is the half that still needs
// the request.
export * from '@atoll/core/atproto/session'

export interface SessionDeps {
  /** The app-session id carried by the browser cookie, if any. */
  readSid: () => string | undefined
  loadAppSession: (sid: string) => Promise<SessionUser | null>
  /** Live repo client for the viewer; throws when the grant is unusable. */
  restoreRepo: (did: string) => Promise<RepoClient>
  /** Drop the app session and its cookie, so the viewer is fully signed out. */
  endAppSession: (sid: string) => Promise<void>
}

/**
 * Resolve the viewer's session from the app-session cookie.
 *
 * The app session (a 30-day cookie, all `getCurrentUser` reads) and the OAuth
 * grant behind it expire independently, and the grant goes first — atproto
 * caps a public client's session at two weeks and refuses a refresh the
 * moment it is revoked. Nothing used to reconcile the two, which is VEN-856's
 * second half: the header kept showing an account for the cookie's full
 * month while every gated feature reported signed-out, and no amount of
 * reloading converged.
 *
 * So when the grant is provably gone, the app session goes with it. The next
 * request then starts from a clean signed-out state — header included —
 * rather than the same half-signed-in one.
 *
 * `isExpectedSessionError` is what "provably gone" means: the OAuth client
 * raises those only once it has concluded the grant cannot be used again
 * (revoked upstream, refresh rejected, nothing in its store) and has deleted
 * its own copy. Anything else — redis unreachable, the PDS timing out — is a
 * transient failure that must leave the session intact; signing people out
 * on a blip would be worse than the bug being fixed.
 */
export async function resolveSession(
  deps: SessionDeps,
): Promise<AtprotoSession | null> {
  const sid = deps.readSid()
  if (!sid) return null

  let user: SessionUser | null
  try {
    user = await deps.loadAppSession(sid)
  } catch (error) {
    // A broken session store must not 500 public pages; the viewer just
    // appears signed out until it recovers.
    console.error('app session lookup failed', error)
    return null
  }
  if (!user) return null

  try {
    return atprotoSessionFromRepo(user.did, await deps.restoreRepo(user.did))
  } catch (error) {
    console.error('atproto session restore failed', error)
    if (isExpectedSessionError(error)) {
      try {
        await deps.endAppSession(sid)
      } catch (cleanupError) {
        // Best effort: the viewer still reads as signed out this request,
        // and the next one will try the teardown again.
        console.warn(
          'app session teardown after dead grant failed',
          cleanupError,
        )
      }
    }
    return null
  }
}

function defaultSessionDeps(): SessionDeps {
  return {
    readSid: () => getCookie(SESSION_COOKIE_NAME),
    loadAppSession: (sid) => getAppSession(getAuthKv(), sid),
    restoreRepo: async (did) => {
      // `restore` refreshes expired tokens through the distributed lock and
      // throws when the grant is gone (revoked upstream, store expiry).
      const oauthSession = await getOAuthClient().restore(did)
      const repo = new Agent(oauthSession).com.atproto.repo
      return {
        createRecord: (input) => repo.createRecord(input),
        putRecord: (input) => repo.putRecord(input),
        deleteRecord: (input) => repo.deleteRecord(input),
        listRecords: (input) => repo.listRecords(input),
      }
    },
    endAppSession: async (sid) => {
      // The KV delete is what actually signs the viewer out; clearing the
      // cookie only saves every later request a pointless KV miss. Deleting
      // first keeps that order of importance if the header write fails.
      await deleteAppSession(getAuthKv(), sid)
      setResponseHeader(
        'Set-Cookie',
        clearSessionCookie({ secure: isSecureContext(getRequestUrl()) }),
      )
    },
  }
}

export function getSession(): Promise<AtprotoSession | null> {
  return resolveSession(defaultSessionDeps())
}

/**
 * The cheap identity read: who the app-session cookie says the viewer is,
 * from one KV get — no OAuth restore, no lock, no token refresh. The one
 * place "cookie → app session" is spelled out for callers that don't need a
 * working grant (header chrome, app-side preferences); repo writes keep
 * paying for getSession.
 */
export async function getAppSessionUser(): Promise<SessionUser | null> {
  const sid = getCookie(SESSION_COOKIE_NAME)
  if (!sid) return null
  return getAppSession(getAuthKv(), sid)
}
