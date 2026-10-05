import '@tanstack/react-start/server-only'
import { OAuthResolverError } from '@atproto/oauth-client-node'
import type { HandleResolver } from '@atproto/oauth-client-node'
import { normalizeLoginInput } from '#/lib/auth/handle'
import { getHandleResolver } from '#/lib/auth/handle-resolver'
import type { StartLoginResult } from '#/lib/auth/login-errors'
import { getOAuthClient } from '#/lib/auth/oauth'

export interface LoginDeps {
  resolveHandle: HandleResolver['resolve']
  // `state` is the sanitized returnTo path; the options-object shape the
  // OAuth client wants stays confined to this adapter.
  authorize: (identifier: string, state?: string) => Promise<URL>
}

function defaultDeps(): LoginDeps {
  return {
    resolveHandle: (handle, options) =>
      getHandleResolver().resolve(handle, options),
    authorize: (identifier, state) =>
      getOAuthClient().authorize(
        identifier,
        state === undefined ? undefined : { state },
      ),
  }
}

// Bounds the diagnostic lookup below. It only ever runs after a sign-in has
// already failed, so it must not turn a fast failure into a hung request.
// `getHandleResolver` holds each leg to its own deadline as well — the signal
// alone cannot, since the DNS leg honours none — so this is belt and braces.
const RESOLVE_TIMEOUT_MS = 5000

/**
 * Turn what the user typed into the URL their account host should be sent to.
 *
 * `authorize()` throws the same way for "no such handle" as it does for "our
 * own OAuth client is broken", and reporting the second as the first is what
 * VEN-856 was: the authorization server could not fetch our client metadata,
 * every handle came back as "check the spelling", and people re-typed a
 * correct handle indefinitely.
 *
 * The first cut is the error class. `OAuthResolverError` is thrown only
 * once authorize() has reached the user's side of the flow — their handle,
 * DID document, PDS, or its authorization server. Every other failure
 * (client metadata unreachable, state store down, network out) is ours, and
 * there is nothing the user can do but wait.
 *
 * The cut is not perfect in one direction: a handful of plain errors
 * authorize() raises *after* resolving the identity — an authorization server
 * with no PAR endpoint, a non-http(s) authorization endpoint — are permanent
 * faults on the host's side that land in `unavailable` and so get told to try
 * again later. Telling those apart would mean matching on the library's error
 * strings, and getting that matching wrong would re-create VEN-856 the
 * expensive way round: our own outages blamed on the user's host.
 *
 * Only then is the handle resolved, to split "we have never heard of that
 * handle" from "the identity behind it will not start a session". Doing it
 * up front would add a DNS round trip to every successful sign-in —
 * authorize() resolves the handle itself — for an answer the success path
 * never reads.
 */
export async function startLogin(
  raw: string,
  // Already-sanitized app-internal path (see sanitizeReturnTo); rides the
  // OAuth state parameter so the callback knows where to land the viewer.
  returnTo?: string,
  deps: LoginDeps = defaultDeps(),
): Promise<StartLoginResult> {
  const identifier = normalizeLoginInput(raw)
  if (identifier === null) {
    return { ok: false, error: 'invalid-handle' }
  }

  try {
    const url = await deps.authorize(identifier, returnTo)
    return { ok: true, url: url.toString() }
  } catch (error) {
    console.error('atproto authorize failed', identifier, error)
    if (!(error instanceof OAuthResolverError)) {
      return { ok: false, error: 'unavailable' }
    }
  }

  // A DID is handed to authorize() as-is; the app never resolves one, so
  // there is nothing here to narrow the failure down with.
  if (identifier.startsWith('did:')) {
    return { ok: false, error: 'start-failed' }
  }

  try {
    const did = await deps.resolveHandle(identifier, {
      signal: AbortSignal.timeout(RESOLVE_TIMEOUT_MS),
    })
    // A handle that resolves and still fails above means the identity
    // behind it will not start a session — a stale `_atproto` record that
    // fails authorize()'s bi-directional check, a DID document with no
    // PDS, a host whose authorization server is misconfigured. "Try again
    // in a moment" would be as wrong there as "check the spelling".
    return did === null
      ? { ok: false, error: 'resolve-failed' }
      : { ok: false, error: 'start-failed' }
  } catch (error) {
    // Resolution broke too, so nothing is known about the handle and
    // blaming it would be a guess.
    console.error('handle resolution failed', identifier, error)
    return { ok: false, error: 'unavailable' }
  }
}
