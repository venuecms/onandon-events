import '@tanstack/react-start/server-only'
import { DEFAULT_APPVIEW } from '#/lib/events/backfill'
import { isObject } from '#/lib/utils'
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

// getProfiles accepts at most this many actors per request.
const PROFILES_BATCH_MAX = 25

// Batch companion for surfaces that label many repos at once (the starter
// packs screen): one getProfiles round trip per 25 DIDs instead of one
// getProfile per DID. Same degradation contract — any failure resolves to
// "no profile" for the DIDs it covered, never an error.
export async function fetchActorProfiles(
  dids: string[],
  fetchFn: FetchLike = timedProfileFetch,
  appViewUrl: string = DEFAULT_APPVIEW,
): Promise<Map<string, ActorProfile>> {
  const out = new Map<string, ActorProfile>()
  const unique = [...new Set(dids)]
  const chunks: string[][] = []
  for (let i = 0; i < unique.length; i += PROFILES_BATCH_MAX) {
    chunks.push(unique.slice(i, i + PROFILES_BATCH_MAX))
  }
  await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const query = chunk
          .map((did) => `actors=${encodeURIComponent(did)}`)
          .join('&')
        const res = await fetchFn(
          `${appViewUrl}/xrpc/app.bsky.actor.getProfiles?${query}`,
        )
        if (!res.ok) return
        const body: unknown = await res.json()
        if (!isObject(body) || !Array.isArray(body.profiles)) return
        const profiles: unknown[] = body.profiles
        for (const raw of profiles) {
          if (!isObject(raw) || typeof raw.did !== 'string') continue
          const profile = parseActorProfile(raw)
          if (profile) out.set(raw.did, profile)
        }
      } catch {
        // This chunk's DIDs stay unlabeled; the caller degrades per DID.
      }
    }),
  )
  return out
}
