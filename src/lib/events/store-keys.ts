// The redis key contract the parity gate audits, shared with the store
// instead of re-typed there: src/lib/events/store.ts builds these keys when
// it writes, and src/lib/db/parity.ts scans the same constants when it
// verifies the cutover — so a renamed or re-versioned key (both have
// precedent: the extras URI→did/rkey migration, the versioned feed zset)
// breaks the gate's compile instead of letting it scan a stale pattern,
// find nothing, and report a vacuous SAFE. Only the shapes the gate reads
// live here; the store's other ~15 key families stay private to store.ts
// and derive from the same KEY_PREFIX.
//
// Free of the server-only marker and importing only the pure parse module,
// because the parity script runs under plain node (see
// scripts/verify-store-parity.ts), which store.ts's
// @tanstack/react-start/server-only import forbids.
import { parseAtUri } from './parse.ts'

// Guarded against a bare `process` reference, unlike store.ts's old copy:
// that copy sat behind the server-only marker, while this module is visible
// to the client bundle's import graph and neither bundle guard
// (importProtection, client-safe-imports.test.ts) flags a plain env read —
// an unguarded one would throw at hydration if a client component ever
// imported a key helper (the VEN-841 failure class).
export const KEY_PREFIX =
  typeof process === 'undefined'
    ? 'venue:v1'
    : (process.env.REDIS_KEY_PREFIX ?? 'venue:v1')

export const EVENT_PREFIX = `${KEY_PREFIX}:event:`
export function eventKey(uri: string) {
  return EVENT_PREFIX + uri
}

// Extras are keyed by (did, rkey), not by event URI (VEN-847): a sidecar
// cannot know which event collection its target lives in, so a URI key
// forced one write per configured collection. The pair is unique per repo
// across collections, so every sidecar has exactly one home and the
// read-time join derives the key from the event's own did/rkey.
export const EXTRAS_PREFIX = `${KEY_PREFIX}:extras:`
// Single identity string for a (did, rkey) pair, shared by the redis key and
// the memory map. The separator must be '/': it can appear in neither a did
// nor an rkey, while ':' is legal in both (did:web dids, rkey charset), so a
// colon join would let two distinct pairs collide on one key.
export function extrasId(did: string, rkey: string) {
  return `${did}/${rkey}`
}
export function extrasKeyOfId(eid: string) {
  return EXTRAS_PREFIX + eid
}
export function extrasKey(did: string, rkey: string) {
  return extrasKeyOfId(extrasId(did, rkey))
}
// The extras identity of an event URI, for callers that only have the URI:
// store.ts's delete paths, and the parity gate's normalization of legacy
// pre-VEN-847 keys (which are full at:// uris). Null when it isn't a
// well-formed at:// record reference.
export function extrasIdOfUri(uri: string): string | null {
  const id = parseAtUri(uri)
  return id ? extrasId(id.did, id.rkey) : null
}

export const ORDER_KEY = `${KEY_PREFIX}:events:by-start`
export const REPOS_KEY = `${KEY_PREFIX}:repos`
export const VENUE_PRESENCE_KEY = `${KEY_PREFIX}:venue-presence`
