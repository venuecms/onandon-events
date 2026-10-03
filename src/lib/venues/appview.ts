import '@tanstack/react-start/server-only'
import { DEFAULT_APPVIEW } from '#/lib/events/backfill'
import { parseActorProfile } from './profile'
import type { FetchLike } from '#/lib/events/backfill'
import type { ActorProfile } from './types'

// Venue identity (handle, display name, avatar) comes from the public bsky
// appview, which resolves any DID the network has crawled without us running
// PLC/DID-doc resolution ourselves.
//
// Tighter deadline than backfill's timedFetch: this fetch sits on the venue
// page's critical path, where a slow appview must cost at most 4s, not the
// backfill sweep's 10s budget.
const PROFILE_TIMEOUT_MS = 4000

const timedProfileFetch: FetchLike = (url) =>
  globalThis.fetch(url, { signal: AbortSignal.timeout(PROFILE_TIMEOUT_MS) })

// Identity is decoration on a venue page: a down or slow appview (or a DID it
// has never seen) degrades to null and the page renders from events/presence.
export async function fetchActorProfile(
  did: string,
  fetchFn: FetchLike = timedProfileFetch,
  appViewUrl: string = DEFAULT_APPVIEW,
): Promise<ActorProfile | null> {
  try {
    const res = await fetchFn(
      `${appViewUrl}/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(did)}`,
    )
    if (!res.ok) return null
    return parseActorProfile(await res.json())
  } catch {
    return null
  }
}
