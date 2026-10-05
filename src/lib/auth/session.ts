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
import { isObject } from '#/lib/utils'

// Server-side auth seam. Record-writing features (RSVP, saved feeds, venue
// claims) depend only on this interface, so they were able to land before
// the OAuth login flow (VEN-824/VEN-845) that now implements it.

export type RecordRef = { uri: string; cid: string }

export type ListedRecord = {
  uri: string
  cid: string
  value: Record<string, unknown>
}

// The subset of com.atproto.repo.* a signed-in viewer's session must expose.
// All calls operate on the viewer's own repo.
export type AtprotoSession = {
  did: string
  createRecord: (input: {
    collection: string
    record: Record<string, unknown>
  }) => Promise<RecordRef>
  putRecord: (input: {
    collection: string
    rkey: string
    record: Record<string, unknown>
  }) => Promise<RecordRef>
  deleteRecord: (input: { collection: string; rkey: string }) => Promise<void>
  listRecords: (input: {
    collection: string
    limit?: number
    cursor?: string
  }) => Promise<{ records: ListedRecord[]; cursor?: string }>
}

// Structural slice of `Agent.com.atproto.repo` — the four calls the seam
// needs, declared narrowly so tests can fake a repo without an Agent.
export type RepoClient = {
  createRecord: (input: {
    repo: string
    collection: string
    record: Record<string, unknown>
  }) => Promise<{ data: { uri: string; cid: string } }>
  putRecord: (input: {
    repo: string
    collection: string
    rkey: string
    record: Record<string, unknown>
  }) => Promise<{ data: { uri: string; cid: string } }>
  deleteRecord: (input: {
    repo: string
    collection: string
    rkey: string
  }) => Promise<unknown>
  listRecords: (input: {
    repo: string
    collection: string
    limit?: number
    cursor?: string
  }) => Promise<{
    data: {
      records: Array<{ uri: string; cid: string; value: unknown }>
      cursor?: string
    }
  }>
}

/** Bind the seam to a repo client, pinning every call to the viewer's repo. */
export function atprotoSessionFromRepo(
  did: string,
  repo: RepoClient,
): AtprotoSession {
  return {
    did,
    createRecord: async ({ collection, record }) => {
      const res = await repo.createRecord({ repo: did, collection, record })
      return { uri: res.data.uri, cid: res.data.cid }
    },
    putRecord: async ({ collection, rkey, record }) => {
      const res = await repo.putRecord({ repo: did, collection, rkey, record })
      return { uri: res.data.uri, cid: res.data.cid }
    },
    deleteRecord: async ({ collection, rkey }) => {
      await repo.deleteRecord({ repo: did, collection, rkey })
    },
    listRecords: async ({ collection, limit, cursor }) => {
      const res = await repo.listRecords({
        repo: did,
        collection,
        limit,
        cursor,
      })
      return {
        records: res.data.records.map((rec) => ({
          uri: rec.uri,
          cid: rec.cid,
          value: isObject(rec.value) ? rec.value : {},
        })),
        cursor: res.data.cursor,
      }
    },
  }
}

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
