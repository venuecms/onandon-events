// Discovery preferences saved to the account: the region and interests the
// viewer picked during onboarding. localStorage already keeps them on the
// device (see first-run.ts); this copy is what lets the picks survive a new
// device or browser, and is what "save your filters" means for a signed-in
// viewer. Stored app-side in the auth KV rather than the viewer's repo: these
// are preferences about *this app's* feed, not portable social data like
// follows.

import {
  discoveryPrefsInputSchema,
  discoveryPrefsPatchInputSchema,
} from '@onandon-events/contracts'
import { createJsonStore } from '../auth/kv.ts'
import { getAuthKv } from '../auth/oauth.ts'
import { getAppSessionUser } from '../auth/session.ts'
import { environmentKey } from '../redis.ts'
import type { AuthRequest } from '../auth/request.ts'
import type { AuthKv } from '../auth/kv.ts'
import type {
  DiscoveryPrefs,
  DiscoveryPrefsPatch,
} from '@onandon-events/contracts'

export type {
  DiscoveryPrefs,
  DiscoveryPrefsPatch,
} from '@onandon-events/contracts'

// A year without a save and the picks are stale guidance anyway; the TTL
// keeps prefs for abandoned accounts from accumulating forever in a KV
// where every other writer bounds its keys.
const PREFS_TTL_SECONDS = 60 * 60 * 24 * 365

// The auth:* namespace is the one this KV documents and operators scan;
// same key-record shape as app-session.ts and the oauth stores — including
// environmentKey, which they all wrap with and this one originally missed:
// a preview deployment on the shared Redis must not read or clobber
// production viewers' picks. Production keys were always bare, so nothing
// moves there; picks stored by non-production deployments before the fix
// sit under the bare key and read back as null once, which is one re-run
// of the first-run gate on preview — the price of closing the leak.
const prefsStore = (kv: AuthKv) =>
  createJsonStore<DiscoveryPrefs>(
    kv,
    (did) => environmentKey(`auth:prefs:discovery:${did}`),
    PREFS_TTL_SECONDS,
  )

// Server fns are public endpoints: the payload is normalized through the
// same gates the client applies (parseRegion, normalizeInterests), so a
// forged request can store nothing the UI couldn't have produced.
export function toDiscoveryPrefs(data: unknown): DiscoveryPrefs {
  return discoveryPrefsInputSchema.parse(data)
}

// What a save may carry since the welcome screen lost its interests picker
// (VEN-1068): `interests: null` is "no opinion" — a device with nothing in
// localStorage cannot tell "never picked" from "picked on another device",
// and no UI can re-enter a wiped list — while an explicit [] stays a clear,
// so a future editor can still empty the account copy through the same
// endpoint. The region stays a plain write: the screen still edits it, and
// a stale copy is one tap to restore.
export function toDiscoveryPrefsPatch(data: unknown): DiscoveryPrefsPatch {
  return discoveryPrefsPatchInputSchema.parse(data)
}

// The record a patch resolves to. The read is deliberately not swallowed:
// answering a null-interests patch means knowing what is stored, and
// guessing [] on a failed read would wipe picks nothing can re-create. A KV
// that cannot serve this GET is about to fail the SET anyway, and a failed
// save leaves the picks on the device to retry.
export async function resolvePrefsWrite(
  kv: AuthKv,
  did: string,
  patch: DiscoveryPrefsPatch,
): Promise<DiscoveryPrefs> {
  if (patch.interests !== null) {
    return { region: patch.region, interests: patch.interests }
  }
  const stored = await readDiscoveryPrefs(kv, did)
  return { region: patch.region, interests: stored?.interests ?? [] }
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

// The signed-in viewer's own picks, for the server fns that carry them in a
// payload (fetchOnboarding, fetchFollowSuggestions). One owner for three
// decisions the call sites used to each restate: identity comes from the app
// session — only the DID is needed, which getAppSessionUser already holds,
// keeping this KV GET off the full session restore's critical path (lock,
// possible PDS token refresh) and in parallel with it; signed out there is
// nothing to read; and any failure collapses to null, because prefs are
// guidance and a blipped KV read must not degrade the page carrying them.
// Never rejects, so it can ride a gather unawaited. (fetchForYou reads the
// same picks but gates them on the *restored* session instead: its payload
// documents prefs as null signed out, and the two session sources can
// disagree when the OAuth restore blips.)
export function readViewerDiscoveryPrefs(
  request: AuthRequest,
): Promise<DiscoveryPrefs | null> {
  return (async () => {
    const user = await getAppSessionUser(request)
    return user ? readDiscoveryPrefs(getAuthKv(), user.did) : null
  })().catch(() => null)
}
