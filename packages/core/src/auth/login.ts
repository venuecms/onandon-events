import { OAuthResolverError } from '@atproto/oauth-client-node'
import type { HandleResolver } from '@atproto/oauth-client-node'
import { normalizeLoginInput } from './handle.ts'
import { getHandleResolver } from './handle-resolver.ts'
import type { StartLoginResult } from '@onandon/events-contracts'
import { getOAuthClient } from './oauth.ts'

export interface LoginDeps {
  resolveHandle: HandleResolver['resolve']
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

// Runs only after a sign-in already failed, so it must not hang that failure.
const RESOLVE_TIMEOUT_MS = 5000

/**
 * `OAuthResolverError` means the user's side of the flow failed; anything else
 * is ours (`unavailable`). Only then is the handle resolved, to split unknown
 * from won't-start; up front it would add a DNS round trip to every sign-in.
 */
export async function startLogin(
  raw: string,
  // Already sanitized; rides the OAuth state parameter.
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

  // The app never resolves a DID, so there is nothing to narrow the failure with.
  if (identifier.startsWith('did:')) {
    return { ok: false, error: 'start-failed' }
  }

  try {
    const did = await deps.resolveHandle(identifier, {
      signal: AbortSignal.timeout(RESOLVE_TIMEOUT_MS),
    })
    return did === null
      ? { ok: false, error: 'resolve-failed' }
      : { ok: false, error: 'start-failed' }
  } catch (error) {
    console.error('handle resolution failed', identifier, error)
    return { ok: false, error: 'unavailable' }
  }
}
