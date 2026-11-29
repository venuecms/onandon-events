// The store's connection contract and the expressions that have to agree with
// the schema `supabase/migrations/` applies — this module must stay free of
// node-only imports. The explicit .ts extension is what keeps the graph
// loadable under plain node.
import { latestEventMs } from '../events/parse.ts'
import type { EventTimes } from '../events/parse.ts'

export type DbRow = Record<string, unknown>

// The least client the store needs; satisfied by pg.Pool and PGlite alike.
// One statement per call: pg's extended protocol and PGlite's parameterized
// path both take one.
export type DbClient = {
  query: <T extends DbRow = DbRow>(
    text: string,
    values?: unknown[],
  ) => Promise<{ rows: T[] }>
}

// Which store lineage a repo's complete walks have been feeding. A rev-skip is
// only sound when the walk that stamped the rev wrote into the store that now
// serves reads, so bumping this forces a full re-walk per repo — two of them
// for a repo holding something stale, since a walk that removes reports itself
// incomplete. 3 is the first generation whose walks *remove* as well as upsert,
// so a generation-2 stamp vouches only for what the repo published.
export const STORE_GENERATION = 4

// The SQL twin of orderScore/eventTimeMs: the later of ends/starts, falling
// back to createdAt and then the epoch. Beside the schema because the
// serving-horizon reads and the retention DELETE both build on it. Deliberately
// NOT indexed: horizonClause keeps nearly every row precisely because the trim
// deleted the rest, so the planner would never pick an index — and an
// expression index would tax every upsert for a structure nothing scans.
export function orderTsSql(ref: string): string {
  return `coalesce(greatest(${ref}.ends_at, ${ref}.starts_at), ${ref}.created_at, 'epoch'::timestamptz)`
}

// The bounds are the years toISOString renders in the plain 4-digit form;
// outside them it emits the expanded form Postgres rejects, so a record can
// pass the JS ingest gate while its pg row reads as undated.
const PG_TS_MIN_MS = Date.parse('0001-01-01T00:00:00.000Z')
const PG_TS_MAX_MS = Date.parse('9999-12-31T23:59:59.999Z')

export function pgTsMs(value: string | undefined): number | null {
  if (!value) return null
  const ms = Date.parse(value)
  if (!Number.isFinite(ms) || ms < PG_TS_MIN_MS || ms > PG_TS_MAX_MS) {
    return null
  }
  return ms
}

// orderTsSql evaluated in JS. The latest-of-starts/ends-else-createdAt
// structure is latestEventMs, so the two can only differ in the timestamp
// parser.
export function pgOrderMs(times: EventTimes): number {
  return latestEventMs(times, pgTsMs) ?? 0
}
