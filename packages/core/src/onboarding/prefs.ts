import {
  discoveryPrefsInputSchema,
  discoveryPrefsPatchInputSchema,
} from '@onandon/events-contracts'
import { createJsonStore } from '../auth/kv.ts'
import { getAuthKv } from '../auth/oauth.ts'
import { getAppSessionUser } from '../auth/session.ts'
import { environmentKey } from '../redis.ts'
import type { AuthRequest } from '../auth/request.ts'
import type { AuthKv } from '../auth/kv.ts'
import type {
  DiscoveryPrefs,
  DiscoveryPrefsPatch,
} from '@onandon/events-contracts'

export type {
  DiscoveryPrefs,
  DiscoveryPrefsPatch,
} from '@onandon/events-contracts'

const PREFS_TTL_SECONDS = 60 * 60 * 24 * 365

// environmentKey: a preview deployment on the shared Redis must not touch
// production viewers' picks.
const prefsStore = (kv: AuthKv) =>
  createJsonStore<DiscoveryPrefs>(
    kv,
    (did) => environmentKey(`auth:prefs:discovery:${did}`),
    PREFS_TTL_SECONDS,
  )

export function toDiscoveryPrefs(data: unknown): DiscoveryPrefs {
  return discoveryPrefsInputSchema.parse(data)
}

// `interests: null` keeps the stored copy (a device can't tell "never picked"
// from "picked elsewhere"); an explicit [] clears it.
export function toDiscoveryPrefsPatch(data: unknown): DiscoveryPrefsPatch {
  return discoveryPrefsPatchInputSchema.parse(data)
}

// The read is not swallowed: guessing [] on a failed read would wipe picks
// nothing can re-create.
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

// Never rejects, so it can ride a gather unawaited; reads the app session,
// not the restored one, to stay off the restore's critical path.
export function readViewerDiscoveryPrefs(
  request: AuthRequest,
): Promise<DiscoveryPrefs | null> {
  return (async () => {
    const user = await getAppSessionUser(request)
    return user ? readDiscoveryPrefs(getAuthKv(), user.did) : null
  })().catch(() => null)
}
