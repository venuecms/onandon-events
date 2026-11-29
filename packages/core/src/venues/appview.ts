import { DEFAULT_APPVIEW } from '../events/backfill.ts'
import { isObject } from '../utils.ts'
import { parseActorProfile } from './profile.ts'
import type { FetchLike } from '../events/backfill.ts'
import type { ActorProfile } from './types.ts'

// Tighter than backfill's 10s: this sits on the venue page's critical path.
const PROFILE_TIMEOUT_MS = 4000

const timedProfileFetch: FetchLike = (url) =>
  globalThis.fetch(url, { signal: AbortSignal.timeout(PROFILE_TIMEOUT_MS) })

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

// getProfiles' per-request actor limit.
const PROFILES_BATCH_MAX = 25

// Up to 400 DIDs (16 chunks): eight wide finishes in two rounds, inside the
// walk budget, without the rate-limit self-outage of opening them all at once.
const PROFILES_CONCURRENCY = 8

// Workers stop claiming chunks past this, bounding stacked timeouts on the
// For You critical path; unresolved DIDs already render as a count.
const PROFILES_WALK_BUDGET_MS = PROFILE_TIMEOUT_MS

// Any failure resolves to "no profile" for its DIDs, never an error.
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
  const fetchChunk = async (chunk: string[]): Promise<void> => {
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
  }
  let next = 0
  const deadline = Date.now() + PROFILES_WALK_BUDGET_MS
  await Promise.all(
    Array.from(
      { length: Math.min(PROFILES_CONCURRENCY, chunks.length) },
      async () => {
        // Gate the claim, not the request: an abandoned claimed index would be a hole.
        while (Date.now() < deadline) {
          const i = next++
          if (i >= chunks.length) return
          await fetchChunk(chunks[i])
        }
      },
    ),
  )
  return out
}
