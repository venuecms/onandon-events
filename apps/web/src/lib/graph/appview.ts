import '@tanstack/react-start/server-only'
import { DEFAULT_APPVIEW } from '#/lib/events/backfill'
import { isObject } from '#/lib/utils'
import type { FetchLike } from '#/lib/events/backfill'

// Both viewer-scoped legs need one question answered: which of these actors
// does the viewer follow? app.bsky.graph.getRelationships answers it exactly
// for a batch of DIDs in one public-appview round trip, instead of paginating
// the viewer's entire follow collection — thousands of records for a large
// account, and a budget on that walk can only ever return a prefix.
//
// The activity column (VEN-869) asks about the actors on the page; the feed's
// friend-published leg (VEN-1086) asks about the store's event publishers. Both
// batches are bounded by something of ours rather than by the viewer, and the
// worker pool below spends them as a slow walk rather than a request burst.

// The most one chunk may cost, the same deadline as the profile fetches.
const GRAPH_TIMEOUT_MS = 4000

// Every chunk keeps that full ceiling, deliberately *not* clamped to what is
// left of the batch budget: a clamp would abort the in-flight request at the
// deadline, and an aborted request reads as a hard appview failure where the
// batch merely ran out of time. The budget is enforced around the walk instead.
const timedGraphFetch: FetchLike = (url) =>
  globalThis.fetch(url, { signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS) })

// getRelationships accepts at most this many `others` per request.
const RELATIONSHIPS_BATCH_MAX = 30

// Chunks run through a small worker pool, not one unbounded Promise.all: the
// walk's input scales with the social log (REDIS_MAX_ACTIVITY), and an env bump
// must widen the walk's duration, never the burst of sockets this server opens
// against the public appview. One For You request runs two of these batches
// side by side, so its ceiling is twice the pool.
const RELATIONSHIPS_CONCURRENCY = 4

// What the publishers batch may cost, across every chunk, and the only bound on
// that leg's slowness: `fetchForYou` awaits it, and only the cron route raises
// its maxDuration (nitro.config.ts), so a budget the platform's default
// outlasts is no budget at all. It has to trip first — an exceeded budget
// degrades the leg with a note, where a killed function loses the whole page.
//
// Carried by that caller rather than defaulted here: the activity walk is a
// chunk or two and wants no total bound at all. Raced against the walk rather
// than only checked between chunks, so this is the wall-clock bound and not an
// approximate one — still several times a healthy run, where the publisher list
// is ~22 chunks over six waves.
//
// An error, never a partial answer: a truncated result is indistinguishable
// from "follows none of these" and would be cached as fact.
export const RELATIONSHIPS_BUDGET_MS = 5_000

// Thrown when the batch runs out of budget, apart from the hard failures, so a
// caller can tell "the appview is slow right now" from "the appview is broken".
// The answer is unknown either way; how long to stop asking is not.
export class RelationshipsBudgetError extends Error {
  constructor() {
    super('getRelationships exceeded its batch budget')
    this.name = 'RelationshipsBudgetError'
  }
}

// The subset of `dids` the viewer follows on Bluesky. Throws when any chunk
// fails (network error, non-2xx, unrecognizable body) or when the batch
// outlasts `budgetMs`: either way the answer is "unknown", not "follows none
// of these", and the callers surface it as a degraded payload instead of
// quietly rendering a feed narrowed to venue-only items as healthy.
export async function fetchFollowedAmong(
  viewerDid: string,
  dids: string[],
  fetchFn?: FetchLike,
  appViewUrl: string = DEFAULT_APPVIEW,
  budgetMs: number | null = null,
): Promise<Set<string>> {
  const out = new Set<string>()
  const unique = [...new Set(dids)].filter((did) => did !== viewerDid)
  const chunks: string[][] = []
  for (let i = 0; i < unique.length; i += RELATIONSHIPS_BATCH_MAX) {
    chunks.push(unique.slice(i, i + RELATIONSHIPS_BATCH_MAX))
  }
  const deadline =
    budgetMs === null ? Number.POSITIVE_INFINITY : Date.now() + budgetMs
  const get: FetchLike = fetchFn ?? timedGraphFetch
  const fetchChunk = async (chunk: string[]): Promise<void> => {
    const query = [
      `actor=${encodeURIComponent(viewerDid)}`,
      ...chunk.map((did) => `others=${encodeURIComponent(did)}`),
    ].join('&')
    const res = await get(
      `${appViewUrl}/xrpc/app.bsky.graph.getRelationships?${query}`,
    )
    if (!res.ok) {
      throw new Error(`getRelationships failed with status ${res.status}`)
    }
    const body: unknown = await res.json()
    if (!isObject(body) || !Array.isArray(body.relationships)) {
      throw new Error('getRelationships returned an unrecognizable body')
    }
    const relationships: unknown[] = body.relationships
    for (const raw of relationships) {
      // A followed DID carries `following`: the at-uri of the viewer's
      // follow record. DIDs the appview can't resolve come back as
      // notFoundActor entries without one, and fall out here.
      if (!isObject(raw) || typeof raw.did !== 'string') continue
      if (typeof raw.following !== 'string') continue
      out.add(raw.did)
    }
  }
  let next = 0
  const walk = Promise.all(
    Array.from(
      { length: Math.min(RELATIONSHIPS_CONCURRENCY, chunks.length) },
      async () => {
        for (let i = next++; i < chunks.length; i = next++) {
          // No new request once the budget is gone, so an abandoned batch stops
          // opening sockets rather than running its remaining waves out.
          if (Date.now() >= deadline) throw new RelationshipsBudgetError()
          await fetchChunk(chunks[i])
        }
      },
    ),
  )
  // Handled whatever the race below settles on: once the budget wins, the
  // workers keep running to their own timeouts and their rejection would
  // otherwise surface as an unhandled one.
  void walk.catch(() => {})
  if (budgetMs === null) {
    await walk
    return out
  }
  // Raced rather than only checked between chunks, so the batch cannot overshoot
  // by the wave in flight: `fetchForYou` awaits this, and the overshoot could
  // outlive the platform's default maxDuration. The timer is cleared either way,
  // so a finished walk leaves nothing holding a serverless function open.
  let timer: ReturnType<typeof setTimeout> | undefined
  const expiry = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new RelationshipsBudgetError()), budgetMs)
  })
  try {
    await Promise.race([walk, expiry])
  } finally {
    clearTimeout(timer)
  }
  return out
}
