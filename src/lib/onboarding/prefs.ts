// Discovery preferences saved to the account: the region and interests the
// viewer picked during onboarding. localStorage already keeps them on the
// device (see first-run.ts); this copy is what lets the picks survive a new
// device or browser, and is what "save your filters" means for a signed-in
// viewer. Stored app-side in the auth KV rather than the viewer's repo: these
// are preferences about *this app's* feed, not portable social data like
// follows.

import { createJsonStore } from '#/lib/auth/kv'
import { parseInterests, parseRegion } from '#/lib/onboarding/first-run'
import { isObject } from '#/lib/utils'
import type { SavedRegion } from '#/lib/onboarding/first-run'
import type { AuthKv } from '#/lib/auth/kv'

export type DiscoveryPrefs = {
  region: SavedRegion | null
  interests: string[]
}

// A year without a save and the picks are stale guidance anyway; the TTL
// keeps prefs for abandoned accounts from accumulating forever in a KV
// where every other writer bounds its keys.
const PREFS_TTL_SECONDS = 60 * 60 * 24 * 365

// Bounds the array walk on a public endpoint; the UI can only ever submit
// MAX_INTERESTS picks, so anything near this limit is a forged payload.
const MAX_INTERESTS_INPUT = 100

// The auth:* namespace is the one this KV documents and operators scan;
// same key-record shape as app-session.ts and the oauth stores.
const prefsStore = (kv: AuthKv) =>
  createJsonStore<DiscoveryPrefs>(
    kv,
    (did) => `auth:prefs:discovery:${did}`,
    PREFS_TTL_SECONDS,
  )

// Server fns are public endpoints: the payload is normalized through the
// same gates the client applies (parseRegion, normalizeInterests), so a
// forged request can store nothing the UI couldn't have produced.
export function toDiscoveryPrefs(data: unknown): DiscoveryPrefs {
  if (!isObject(data)) throw new Error('invalid prefs input')
  if (!Array.isArray(data.interests)) throw new Error('interests are required')
  if (data.interests.length > MAX_INTERESTS_INPUT) {
    throw new Error('too many interests')
  }
  const interests = parseInterests(data.interests)
  if (interests === null) throw new Error('interests must be strings')
  return {
    region: data.region === null ? null : parseRegion(data.region),
    interests,
  }
}

export async function readDiscoveryPrefs(
  kv: AuthKv,
  did: string,
): Promise<DiscoveryPrefs | null> {
  const stored = await prefsStore(kv).get(did)
  if (stored === undefined) return null
  try {
    // Re-validated on the way out: the KV is shared infrastructure and a
    // stale or hand-edited entry must degrade to "no prefs", not crash
    // onboarding. parseInterests re-caps what an older, looser write may
    // have stored.
    return toDiscoveryPrefs(stored)
  } catch {
    return null
  }
}

export async function writeDiscoveryPrefs(
  kv: AuthKv,
  did: string,
  prefs: DiscoveryPrefs,
): Promise<void> {
  await prefsStore(kv).set(did, prefs)
}
