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

// Chunks run through a worker pool rather than one unbounded Promise.all.
//
// Be precise about what that buys, because it is narrower than it looks: the
// fan-out it replaced could not stack rounds — every chunk went at once, so a
// hanging appview cost one timeout, not four. What it could do is open a
// socket per chunk simultaneously, and this input stopped being small when
// grouping made the page's actor count a per-card budget rather than a
// per-entry one (activityActorDids): up to 320 DIDs, 13 requests, where the
// pre-grouping page could only ever want 80 and four. Thirteen at once
// against the public appview is the rate-limit self-outage VEN-869 avoided
// for the graph walk.
//
// Eight, not the graph walk's four, and chosen against the ceiling above
// rather than by symmetry: 13 chunks is two rounds at this width, so the
// worst input the code can actually produce finishes well inside the budget
// below and drops nothing. At four it would have been four rounds, and a
// merely slow appview would have hit that budget and lost chunks the
// unbounded version would have returned.
const PROFILES_CONCURRENCY = 8

// And a deadline for the walk as a whole, not just each request in it. The
// per-request timeout bounds one round; two or more rounds of a hanging
// appview stack those timeouts, stacked in turn behind the getRelationships
// walk on the For You handler's critical path, where exceeding the platform's
// function limit turns a degraded payload into a 500.
//
// Past this, workers stop claiming chunks and the walk returns what it has.
// Giving up is cheap because unresolved is already a first-class outcome here:
// the DIDs nobody got to carry no name, and a card renders "7 people are going
// to:" instead of listing them. It only ever bites a *stalled* appview — at
// the width above, the largest input this code produces is two rounds, so a
// working one finishes inside it with everything.
//
// What it bounds, precisely: the walk stops *claiming* work at the budget, so
// the wall clock is this plus at most one request still in flight, i.e. ~2×
// PROFILE_TIMEOUT_MS. Deliberately not an abort mid-request: that round is
// already paid for and its 25 profiles are worth keeping, and a signal would
// throw them away to save nothing.
const PROFILES_WALK_BUDGET_MS = PROFILE_TIMEOUT_MS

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
        // The deadline gates the *claim*, so a worker that gives up hasn't
        // taken a chunk with it — an index consumed and then abandoned would
        // be a hole no other worker goes back for. Never checked mid-request:
        // a round already in flight is paid for and its profiles are worth
        // keeping.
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
