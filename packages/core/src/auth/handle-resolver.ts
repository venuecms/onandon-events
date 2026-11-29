import {
  AtprotoHandleResolverNode,
  CachedHandleResolver,
  XrpcHandleResolver,
} from '@atproto/oauth-client-node'
import type { HandleResolver } from '@atproto/oauth-client-node'
import { DEFAULT_APPVIEW } from '../events/backfill.ts'

/**
 * DNS/well-known first, the app view only as fallback: the index doesn't know
 * fresh handles. The fallback's failures throw rather than become `null`, since
 * the node resolver reports operational failures as `null` too, and a cached
 * `null` tells the user to check their spelling.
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

// Per leg: neither `authorize()` nor `verifyIssuer`'s re-resolution passes a signal.
const LEG_TIMEOUT_MS = 4000

// Composed, so a caller's own signal doesn't cost the request its deadline.
const timedFetch: typeof globalThis.fetch = (input, init) => {
  const deadline = AbortSignal.timeout(LEG_TIMEOUT_MS)
  return globalThis.fetch(input, {
    ...init,
    signal: init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline,
  })
}

/**
 * `dns.resolveTxt` takes no timeout and the DNS resolver drops the signal, so
 * the race settles the promise anyway: `CachedHandleResolver` makes the next
 * attempt wait on an in-flight lookup.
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
        // Or a fast resolution keeps the event loop busy for the full deadline.
        clearTimeout(timer)
      }
    },
  }
}

let resolver: CachedHandleResolver | undefined

/** Shared, so the OAuth client and `startLogin`'s diagnostic lookup hit one cache. */
export function getHandleResolver(): CachedHandleResolver {
  resolver ??= new CachedHandleResolver(
    createLoginHandleResolver(
      withResolveDeadline(
        new AtprotoHandleResolverNode({
          // The well-known resolver otherwise swallows SSRF blocks and 5xx silently.
          onError: (error, { handle }) =>
            console.warn('well-known handle resolution failed', handle, error),
        }),
      ),
      new XrpcHandleResolver(DEFAULT_APPVIEW, { fetch: timedFetch }),
    ),
  )
  return resolver
}
