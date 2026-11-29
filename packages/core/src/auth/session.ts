import { Agent } from '@atproto/api'
import { isExpectedSessionError } from '@atproto/oauth-client-node'
import { deleteAppSession, getAppSession } from './app-session.ts'
import type { SessionUser } from './app-session.ts'
import { clearSessionCookie } from './cookie.ts'
import { getAuthKv, getOAuthClient } from './oauth.ts'
import { requestIsSecure, sessionIdFrom } from './request.ts'
import type { AuthRequest, WithCookie } from './request.ts'
import { atprotoSessionFromRepo } from '../atproto/session.ts'
import type { AtprotoSession, RepoClient } from '../atproto/session.ts'

export interface SessionDeps {
  readSid: () => string | undefined
  loadAppSession: (sid: string) => Promise<SessionUser | null>
  /** Throws when the grant is unusable. */
  restoreRepo: (did: string) => Promise<RepoClient>
  endAppSession: (sid: string) => Promise<void>
}

/**
 * The grant expires before the 30-day app session, so a provably dead grant
 * (`isExpectedSessionError`) ends the app session too. Any other failure is
 * transient and must leave the session intact.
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
    // A broken session store must not 500 public pages.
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
        // Best effort: the next request retries the teardown.
        console.warn(
          'app session teardown after dead grant failed',
          cleanupError,
        )
      }
    }
    return null
  }
}

function requestSessionDeps(
  request: AuthRequest,
  onSessionEnded: (setCookie: string) => void,
): SessionDeps {
  return {
    readSid: () => sessionIdFrom(request),
    loadAppSession: (sid) => getAppSession(getAuthKv(), sid),
    restoreRepo: async (did) => {
      const oauthSession = await getOAuthClient().restore(did)
      const repo = new Agent(oauthSession).com.atproto.repo
      return {
        createRecord: (input) => repo.createRecord(input),
        putRecord: (input) => repo.putRecord(input),
        deleteRecord: (input) => repo.deleteRecord(input),
        listRecords: (input) => repo.listRecords(input),
        uploadBlob: (data, opts) => repo.uploadBlob(data, opts),
      }
    },
    endAppSession: async (sid) => {
      // The KV delete is what signs the viewer out; deleted first in case the
      // caller never applies the cookie.
      await deleteAppSession(getAuthKv(), sid)
      onSessionEnded(clearSessionCookie({ secure: requestIsSecure(request) }))
    },
  }
}

/** The caller must apply the returned cookie, which clears `atoll_sid` for a dead grant. */
export async function getSession(
  request: AuthRequest,
): Promise<WithCookie<AtprotoSession | null>> {
  let setCookie: string | undefined
  const value = await resolveSession(
    requestSessionDeps(request, (cookie) => {
      setCookie = cookie
    }),
  )
  return { value, setCookie }
}

/** One KV read, no OAuth restore: for callers that don't need a working grant. */
export async function getAppSessionUser(
  request: AuthRequest,
): Promise<SessionUser | null> {
  const sid = sessionIdFrom(request)
  if (!sid) return null
  return getAppSession(getAuthKv(), sid)
}
