import '@tanstack/react-start/server-only'
import { DEFAULT_APPVIEW } from '#/lib/events/backfill'
import { isObject } from '#/lib/utils'
import type { FetchLike } from '#/lib/events/backfill'

// Scoping the activity feed to "friends I follow on Bluesky" (VEN-869)
// needs one question answered: which of these actors does the viewer
// follow? app.bsky.graph.getRelationships answers it for a batch of DIDs
// in one public-appview round trip, instead of paginating the viewer's
// entire follow collection — a large account's follows run to thousands of
// records. The caller (resolveScopedActivity) keeps the batch small by
// asking only about actors its venue scope didn't already keep; the worst
// case is still the whole social log's actors, which the worker pool below
// bounds to a slow walk rather than a request burst.
//
// Same critical-path deadline as the profile fetches: the result gates the
// For You column, so a slow appview must cost at most 4s.
const GRAPH_TIMEOUT_MS = 4000

const timedGraphFetch: FetchLike = (url) =>
  globalThis.fetch(url, { signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS) })

// getRelationships accepts at most this many `others` per request.
const RELATIONSHIPS_BATCH_MAX = 30

// Chunks run through a small worker pool, not one unbounded Promise.all:
// the walk's input scales with the social log (REDIS_MAX_ACTIVITY), and an
// env bump must widen the walk's duration, never the burst of simultaneous
// sockets this server opens against the public appview.
const RELATIONSHIPS_CONCURRENCY = 4

// The subset of `dids` the viewer follows on Bluesky. Throws when any chunk
// fails (network error, non-2xx, unrecognizable body): a failed walk means
// "unknown", not "follows none of these", and the callers surface it as a
// degraded activity payload instead of quietly rendering a feed narrowed to
// venue-only items as healthy.
export async function fetchFollowedAmong(
  viewerDid: string,
  dids: string[],
  fetchFn: FetchLike = timedGraphFetch,
  appViewUrl: string = DEFAULT_APPVIEW,
): Promise<Set<string>> {
  const out = new Set<string>()
  const unique = [...new Set(dids)].filter((did) => did !== viewerDid)
  const chunks: string[][] = []
  for (let i = 0; i < unique.length; i += RELATIONSHIPS_BATCH_MAX) {
    chunks.push(unique.slice(i, i + RELATIONSHIPS_BATCH_MAX))
  }
  const fetchChunk = async (chunk: string[]): Promise<void> => {
    const query = [
      `actor=${encodeURIComponent(viewerDid)}`,
      ...chunk.map((did) => `others=${encodeURIComponent(did)}`),
    ].join('&')
    const res = await fetchFn(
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
  await Promise.all(
    Array.from(
      { length: Math.min(RELATIONSHIPS_CONCURRENCY, chunks.length) },
      async () => {
        for (let i = next++; i < chunks.length; i = next++) {
          await fetchChunk(chunks[i])
        }
      },
    ),
  )
  return out
}
