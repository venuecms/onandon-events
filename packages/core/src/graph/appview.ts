import { DEFAULT_APPVIEW } from '../events/backfill.ts'
import { isObject } from '../utils.ts'
import type { FetchLike } from '../events/backfill.ts'

const GRAPH_TIMEOUT_MS = 4000

// Not clamped to the remaining batch budget: an aborted request would read as
// a dead appview rather than a slow one. The budget is enforced around the walk.
const timedGraphFetch: FetchLike = (url) =>
  globalThis.fetch(url, { signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS) })

const RELATIONSHIPS_BATCH_MAX = 30

// Bounds the socket burst against the public appview; a bigger social log
// widens the walk's duration instead.
const RELATIONSHIPS_CONCURRENCY = 4

// Must trip before the platform's default maxDuration kills the page. Raced
// against the walk, and an error rather than a partial answer, which would be
// cached as "follows none of these".
export const RELATIONSHIPS_BUDGET_MS = 5_000

// Distinguishes "appview slow" from "appview broken" so callers can back off differently.
export class RelationshipsBudgetError extends Error {
  constructor() {
    super('getRelationships exceeded its batch budget')
    this.name = 'RelationshipsBudgetError'
  }
}

// Throws rather than answering partially: an unknown answer must surface as
// degraded, not as "follows none of these".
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
      // Unresolvable DIDs come back as notFoundActor without `following`.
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
          if (Date.now() >= deadline) throw new RelationshipsBudgetError()
          await fetchChunk(chunks[i])
        }
      },
    ),
  )
  // Once the budget wins, the workers' later rejection would be unhandled.
  void walk.catch(() => {})
  if (budgetMs === null) {
    await walk
    return out
  }
  // Raced, not only checked between chunks, so the wave in flight can't overshoot.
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
