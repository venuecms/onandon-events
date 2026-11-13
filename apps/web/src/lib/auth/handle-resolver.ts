import '@tanstack/react-start/server-only'
import {
  AtprotoHandleResolverNode,
  CachedHandleResolver,
  XrpcHandleResolver,
} from '@atproto/oauth-client-node'
import type { HandleResolver } from '@atproto/oauth-client-node'
import { DEFAULT_APPVIEW } from '@atoll/core/events/backfill'

/**
 * Handle → DID resolution for sign-in, authoritative source first.
 *
 * Pointing the OAuth client at the app view alone made the Bluesky index the
 * arbiter of who may sign in: `com.atproto.identity.resolveHandle` answers
 * "Unable to resolve handle" for anything it has not crawled — a handle
 * changed minutes ago, an account on a PDS outside that network — and the
 * login form reported that as a misspelling (VEN-856). DNS TXT plus
 * `/.well-known/atproto-did` is the spec's own resolution order and is live
 * the moment the handle's owner configures it.
 *
 * The app view stays behind it as a fallback, and the fallback's failures
 * are deliberately *not* swallowed into `null`. `AtprotoHandleResolverNode`
 * reports almost every operational failure as `null` rather than throwing —
 * `nodeResolveTxtDefault` only rethrows `EBADNAME`, and
 * `WellKnownHandleResolver` turns network errors, SSRF blocks and non-2xx
 * responses into `null` — so a runtime without outbound DNS is
 * indistinguishable here from a handle that does not exist. If the app view
 * cannot adjudicate that, nothing is known about the handle and saying so is
 * the only honest answer; returning `null` would put "check the spelling" in
 * front of every user again — and the cache below would hold that verdict
 * for ten minutes.
 */
export function createLoginHandleResolver(
  authoritative: HandleResolver,
  appView: HandleResolver,
): HandleResolver {
  return {
    async resolve(handle, options) {
      try {
        const did = await authoritative.resolve(handle, options)
        if (did !== null) return did
      } catch (error) {
        options?.signal?.throwIfAborted()
        console.warn('authoritative handle resolution failed', handle, error)
      }
      options?.signal?.throwIfAborted()
      return appView.resolve(handle, options)
    },
  }
}

// One deadline per resolution leg. Both legs need their own because neither
// can inherit a caller's: `authorize()` passes no signal at all, and nor does
// the `noCache` re-resolution `verifyIssuer` runs on every token refresh.
const LEG_TIMEOUT_MS = 4000

// Composed, not replaced: a caller's own signal must not cost the request
// its deadline.
const timedFetch: typeof globalThis.fetch = (input, init) => {
  const deadline = AbortSignal.timeout(LEG_TIMEOUT_MS)
  return globalThis.fetch(input, {
    ...init,
    signal: init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline,
  })
}

/**
 * Hold a resolver to a deadline it would otherwise ignore.
 *
 * `AtprotoHandleResolver` awaits its DNS leg before anything else,
 * `DnsHandleResolver.resolve` drops the options it is handed, and
 * `dns.resolveTxt` accepts no timeout — so a blackholing nameserver hangs
 * every caller until the serverless function is killed, which the browser
 * sees as a sign-in that failed for no stated reason.
 *
 * Two mechanisms, because one is not enough: the signal cancels the
 * well-known fetch and stops the chain between legs, and the race settles
 * this promise even while the DNS lookup is still outstanding. Settling
 * matters as much as the bound — the shared `CachedHandleResolver` keys
 * in-flight work by handle and makes the next attempt wait on it, so an
 * abandoned lookup would turn one slow handle into a permanently slow one.
 */
export function withResolveDeadline(
  resolver: HandleResolver,
  timeoutMs = LEG_TIMEOUT_MS,
): HandleResolver {
  return {
    resolve: async (handle, options) => {
      const deadline = AbortSignal.timeout(timeoutMs)
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        return await Promise.race([
          resolver.resolve(handle, {
            ...options,
            signal: options?.signal
              ? AbortSignal.any([options.signal, deadline])
              : deadline,
          }),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(
              () => reject(new Error(`handle resolution timed out: ${handle}`)),
              timeoutMs,
            )
          }),
        ])
      } finally {
        // Or a fast resolution still keeps the lambda's event loop busy for
        // the full deadline.
        clearTimeout(timer)
      }
    },
  }
}

let resolver: CachedHandleResolver | undefined

/**
 * The one resolver instance the app uses, cached.
 *
 * Shared on purpose: `createHandleResolver` hands a `CachedHandleResolver`
 * straight back instead of wrapping it again, so the OAuth client and
 * `startLogin`'s diagnostic lookup hit the same entries. Without that, every
 * failed sign-in would redo the whole DNS + well-known + app view chain —
 * and the DNS leg cannot be cut short, since `DnsHandleResolver` ignores the
 * abort signal and `dns.resolveTxt` takes none.
 */
export function getHandleResolver(): CachedHandleResolver {
  resolver ??= new CachedHandleResolver(
    createLoginHandleResolver(
      withResolveDeadline(
        new AtprotoHandleResolverNode({
          // The well-known resolver swallows its failures to honour the
          // `null`-means-not-found contract; without this hook an SSRF block
          // or a 5xx on the handle's own domain leaves no trace at all.
          onError: (error, { handle }) =>
            console.warn('well-known handle resolution failed', handle, error),
        }),
      ),
      // Shared appview constant so ATPROTO_APPVIEW_URL reroutes the login
      // fallback together with backfill and venue profile lookups.
      new XrpcHandleResolver(DEFAULT_APPVIEW, { fetch: timedFetch }),
    ),
  )
  return resolver
}
