// Must stay free of node-only imports; the explicit .ts keeps it loadable under plain node.
import { latestEventMs } from '../events/parse.ts'
import type { EventTimes } from '../events/parse.ts'

export type DbRow = Record<string, unknown>

// One statement per call: pg's extended protocol and PGlite's parameterized path both take one.
export type DbClient = {
  query: <T extends DbRow = DbRow>(
    text: string,
    values?: unknown[],
  ) => Promise<{ rows: T[] }>
}

// Bump to force a full re-walk of every repo: a rev-skip is only sound when the walk that
// stamped the rev wrote into the store now serving reads — or, as with the gen-5 cover
// re-parse, when the mapper changed under records that did not.
export const STORE_GENERATION = 5

// The SQL twin of orderScore/eventTimeMs. Deliberately not indexed: the trim leaves nearly
// every row inside the horizon, so the planner would never use it.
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

export function pgOrderMs(times: EventTimes): number {
  return latestEventMs(times, pgTsMs) ?? 0
}
