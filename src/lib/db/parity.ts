// The stage-5 cutover gate (VEN-972): a read-only diff of the redis event
// keyspace against the Postgres store, classified so "redis holds something
// pg doesn't" separates into the divergences the design already accepts and
// the genuine gaps that must be zero before the redis event keyspace is
// dropped.
//
// Accepted divergences, each anchored to the decision that created it:
// - behind the ingest horizon: pg's retention DELETE and redis's trim run at
//   different moments, and a payload today's ingest gate would reject (no
//   parseable dates, or past the horizon) is correctly absent from pg.
// - clock divergence: the stage-4 trade — JS parses expanded-year dates that
//   Postgres cannot render, so the pg row falls back to its createdAt clock
//   (pgOrderMs, the JS twin of orderTsSql) and the retention DELETE reaps it
//   while redis keeps it.
// - pg-only events: redis capacity evictions (REDIS_MAX_INDEXED) and trim
//   timing; pg holding *more* than redis is the migration working.
//
// The gate audits exactly the families the cutover deletes: events, extras,
// venue presence (plus repo coverage as a self-heal signal). Every other key
// the sweep sees is tallied in `residual` — the families that STAY in redis
// (rsvp/post refs, the social activity log, auth sessions, the rebuildable
// derived indexes), so the operator's deletion step can never mistake
// "parity is green" for "the whole prefix is disposable".
//
// Pure module: clients come in as parameters (no store.ts import — that
// carries the server-only marker scripts/verify-store-parity.ts cannot
// bundle under), so the PGlite/FakeRedis tests and the plain-node script
// drive the identical comparison. The key shapes, the payload decoder, and
// both clocks are imported from the modules the store itself runs on, so
// the gate cannot drift onto a stale contract and report a vacuous SAFE.
//
// Relative specifiers with explicit .ts extensions, not the app's `#/*`
// alias: this module must resolve under plain node for the parity script
// (node's subpath-imports map carries no extension, so the alias only
// resolves inside the bundler/vitest).
import {
  ingestCutoffMs,
  parseStoredEvent,
  withinIngestHorizon,
} from '../events/parse.ts'
import {
  EVENT_PREFIX,
  EXTRAS_PREFIX,
  KEY_PREFIX,
  ORDER_KEY,
  REPOS_KEY,
  VENUE_PRESENCE_KEY,
  extrasId,
  extrasIdOfUri,
} from '../events/store-keys.ts'
import { STORE_GENERATION, pgOrderMs } from './migrations.ts'
import type { DbConn } from './migrations.ts'

// The subset of the redis client the comparison reads. Structural, so the
// production client and the test fake both satisfy it without adapters.
export type ParityRedis = {
  scanIterator: (options?: {
    MATCH?: string
    COUNT?: number
  }) => AsyncIterable<string | string[]>
  mGet: (keys: string[]) => Promise<(string | null)[]>
  hKeys: (key: string) => Promise<string[]>
  sCard: (key: string) => Promise<number>
  zCard: (key: string) => Promise<number>
}

// A divergence category: the count is the verdict, the capped sample is
// where to start looking.
export type Gap = { count: number; sample: string[] }

export type ParityReport = {
  nowMs: number
  cutoffMs: number
  generation: number
  events: {
    redisKeys: number
    redisIndexed: number
    pgRows: number
    matched: number
    // Blocks cutover.
    missing: Gap
    // Accepted divergences (see the header).
    behindHorizon: Gap
    clockDivergence: Gap
    unparseable: Gap
    pgOnly: Gap
  }
  extras: {
    redisKeys: number
    // Keys still in the pre-VEN-847 at://-uri shape (missed by the lazy
    // migrateExtrasKeys pass); classified by their derived (did, rkey) so a
    // genuine sidecar gap behind a legacy key still blocks.
    legacyUriKeys: number
    pgRows: number
    matched: number
    missing: Gap
    orphanNoPgEvent: Gap
    pgOnly: Gap
  }
  presence: {
    redisFields: number
    pgRows: number
    redisOnly: Gap
    pgOnly: Gap
  }
  repos: { redisKnown: number; pgRows: number; pgStamped: number }
  // Key count per unaudited family under the prefix (family = first segment
  // after it, e.g. 'rsvp', 'activity', 'text'). These are NOT covered by the
  // verdict: some are rebuildable derived indexes, but rsvp/post/activity
  // are live user data that deliberately stays in redis — a cutover deletes
  // the audited event keyspace, never the whole prefix.
  residual: Record<string, number>
  safeToCutOver: boolean
}

export type ParityOptions = {
  redis: ParityRedis
  db: DbConn
  nowMs: number
  sampleCap?: number
  // A pre-captured keyspace snapshot to audit instead of sweeping live.
  // db/drop.ts passes the exact sweep it will delete, so the verdict and
  // the deletion can never refer to two different sets of keys.
  sweep?: Sweep
  // Same contract for the presence hash: the exact field list the caller
  // will HDEL, audited in place of a live hKeys read.
  presenceFields?: string[]
}

const MGET_CHUNK = 500

class Sampled {
  count = 0
  readonly items: string[] = []
  // A plain assigned field, not a constructor parameter property: this module
  // must stay runnable under node's strip-only TypeScript (see the script
  // header in scripts/verify-store-parity.ts), which rejects the latter.
  private readonly cap: number
  constructor(cap: number) {
    this.cap = cap
  }
  add(item: string): void {
    this.count++
    if (this.items.length < this.cap) this.items.push(item)
  }
  get gap(): Gap {
    return { count: this.count, sample: this.items }
  }
}

// Everything in `ids` that `other` lacks, as a capped sample.
function sampleDiff(
  ids: Iterable<string>,
  other: ReadonlySet<string>,
  cap: number,
): Sampled {
  const out = new Sampled(cap)
  for (const id of ids) if (!other.has(id)) out.add(id)
  return out
}

// MATCH is a glob, and the prefix is operator-controlled (REDIS_KEY_PREFIX):
// an unescaped metacharacter in it would silently empty the scan — the
// vacuous-SAFE failure this module exists to prevent.
function globEscape(literal: string): string {
  return literal.replace(/[\\*?[\]]/g, (c) => '\\' + c)
}

export type Sweep = {
  buckets: Map<string, Set<string>>
  residual: Record<string, number>
}

// The audited keyspace, owned here so the gate's default sweep and the
// deletion in db/drop.ts can never classify and delete two different key
// lists — a family added to one copy but not the other would verify
// vacuously (missing buckets read as empty) and then be dropped unaudited.
export const AUDITED_PREFIXES = [EVENT_PREFIX, EXTRAS_PREFIX]
export const AUDITED_SINGLES = [ORDER_KEY, REPOS_KEY, VENUE_PRESENCE_KEY]

// One SCAN sweep for all audited prefixes: SCAN visits every slot in the DB
// regardless of MATCH, so per-prefix sweeps would multiply the round trips
// by the keyspace size, not the match size. Keys are bucketed client-side,
// deduplicated (SCAN may repeat keys under concurrent writes) and stripped
// to their suffixes; unaudited keys under the prefix are tallied by family
// for the residual report. Exported for db/drop.ts, which deletes through
// the same sweep the gate audits by — never through a re-typed pattern.
export async function sweepKeyspace(
  redis: ParityRedis,
  prefixes: string[],
  auditedKeys: string[],
): Promise<Sweep> {
  const buckets = new Map(prefixes.map((p) => [p, new Set<string>()]))
  const audited = new Set(auditedKeys)
  const residualKeys = new Set<string>()
  const scanPrefix = `${KEY_PREFIX}:`
  const iter = redis.scanIterator({
    MATCH: `${globEscape(scanPrefix)}*`,
    COUNT: 1000,
  })
  for await (const reply of iter) {
    for (const key of Array.isArray(reply) ? reply : [reply]) {
      let bucketed = false
      for (const [prefix, bucket] of buckets) {
        if (key.startsWith(prefix)) {
          bucket.add(key.slice(prefix.length))
          bucketed = true
          break
        }
      }
      if (!bucketed && !audited.has(key)) residualKeys.add(key)
    }
  }
  const residual: Record<string, number> = {}
  for (const key of residualKeys) {
    const rest = key.slice(scanPrefix.length)
    const colon = rest.indexOf(':')
    const family = colon === -1 ? rest : rest.slice(0, colon)
    residual[family] = (residual[family] ?? 0) + 1
  }
  return { buckets, residual }
}

export async function verifyStoreParity(
  opts: ParityOptions,
): Promise<ParityReport> {
  const { redis, db, nowMs } = opts
  const cap = opts.sampleCap ?? 25
  const cutoffMs = ingestCutoffMs(nowMs)

  const sweep =
    opts.sweep ??
    (await sweepKeyspace(redis, AUDITED_PREFIXES, AUDITED_SINGLES))
  const redisUris = sweep.buckets.get(EVENT_PREFIX) ?? new Set<string>()
  const redisExtras = sweep.buckets.get(EXTRAS_PREFIX) ?? new Set<string>()

  // --- events, compared by uri (collection twins are distinct events)
  const pgEvents = await db.query<{ uri: string; did: string; rkey: string }>(
    `select uri, did, rkey from events`,
  )
  const pgUris = new Set(pgEvents.rows.map((r) => r.uri))
  const pgPairs = new Set(pgEvents.rows.map((r) => extrasId(r.did, r.rkey)))

  const missing = new Sampled(cap)
  const behindHorizon = new Sampled(cap)
  const clockDivergence = new Sampled(cap)
  const unparseable = new Sampled(cap)

  const redisOnlyUris = [...redisUris].filter((uri) => !pgUris.has(uri))
  const matched = redisUris.size - redisOnlyUris.length

  for (let start = 0; start < redisOnlyUris.length; start += MGET_CHUNK) {
    const chunk = redisOnlyUris.slice(start, start + MGET_CHUNK)
    const values = await redis.mGet(chunk.map((uri) => EVENT_PREFIX + uri))
    for (let i = 0; i < chunk.length; i++) {
      const raw = values.at(i)
      // The key vanished between SCAN and MGET (a concurrent trim or
      // delete): nothing to compare.
      if (raw === null || raw === undefined) continue
      // Decoded by the store's own reader and judged by the store's own
      // ingest gate — the gate must never classify by rules the store
      // doesn't run on.
      const event = parseStoredEvent(raw)
      if (!event) {
        unparseable.add(chunk[i])
        continue
      }
      if (!withinIngestHorizon(event, cutoffMs)) {
        behindHorizon.add(chunk[i])
        continue
      }
      if (pgOrderMs(event) < cutoffMs) {
        clockDivergence.add(chunk[i])
        continue
      }
      missing.add(chunk[i])
    }
  }

  const pgOnlyEvents = sampleDiff(pgUris, redisUris, cap)

  // --- extras, compared by the (did, rkey) identity both stores key on.
  // Legacy pre-VEN-847 keys (at://did/collection/rkey suffixes the lazy
  // migrateExtrasKeys pass can miss) are normalized to the same identity
  // first: without that, a real sidecar gap hiding behind a legacy key would
  // read as a designed orphan and the gate would pass it.
  let legacyUriKeys = 0
  const extrasMissing = new Sampled(cap)
  const extrasOrphan = new Sampled(cap)
  const redisExtrasIds = new Set<string>()
  for (const suffix of redisExtras) {
    if (!suffix.startsWith('at://')) {
      redisExtrasIds.add(suffix)
      continue
    }
    legacyUriKeys++
    const id = extrasIdOfUri(suffix)
    if (id) {
      redisExtrasIds.add(id)
    } else {
      // A legacy-shaped key nothing can map to pg: block, conservatively —
      // the operator decides whether it is junk.
      extrasMissing.add(suffix)
    }
  }
  const pgExtras = await db.query<{ did: string; rkey: string }>(
    `select did, rkey from event_extras`,
  )
  const pgExtrasIds = new Set(pgExtras.rows.map((r) => extrasId(r.did, r.rkey)))

  let extrasMatched = 0
  for (const id of redisExtrasIds) {
    if (pgExtrasIds.has(id)) {
      extrasMatched++
    } else if (pgPairs.has(id)) {
      extrasMissing.add(id)
    } else {
      // No pg event to join it to: the orphan the stage-4 age-bound sweep
      // deletes by design (see the divergence ledger in store.ts).
      extrasOrphan.add(id)
    }
  }
  const extrasPgOnly = sampleDiff(pgExtrasIds, redisExtrasIds, cap)

  // --- venue presence, one hash field / row per did
  const presenceFields =
    opts.presenceFields ?? (await redis.hKeys(VENUE_PRESENCE_KEY))
  const pgPresence = await db.query<{ did: string }>(
    `select did from venue_presence`,
  )
  const pgPresenceDids = new Set(pgPresence.rows.map((r) => r.did))
  const presenceRedisOnly = sampleDiff(presenceFields, pgPresenceDids, cap)
  const presencePgOnly = sampleDiff(
    pgPresenceDids,
    new Set(presenceFields),
    cap,
  )

  // --- repo coverage: how much of the known network the generation-stamped
  // walk has fed into pg. Informational — gaps above are the verdict; this
  // says whether the self-heal that closes them has finished.
  const redisKnown = await redis.sCard(REPOS_KEY)
  const repoRows = await db.query<{ total: number; stamped: number }>(
    `select count(*)::int as total,
            count(*) filter (where gen = $1)::int as stamped
       from repo_state`,
    [STORE_GENERATION],
  )

  const redisIndexed = await redis.zCard(ORDER_KEY)

  return {
    nowMs,
    cutoffMs,
    generation: STORE_GENERATION,
    events: {
      redisKeys: redisUris.size,
      redisIndexed,
      pgRows: pgEvents.rows.length,
      matched,
      missing: missing.gap,
      behindHorizon: behindHorizon.gap,
      clockDivergence: clockDivergence.gap,
      unparseable: unparseable.gap,
      pgOnly: pgOnlyEvents.gap,
    },
    extras: {
      redisKeys: redisExtras.size,
      legacyUriKeys,
      pgRows: pgExtras.rows.length,
      matched: extrasMatched,
      missing: extrasMissing.gap,
      orphanNoPgEvent: extrasOrphan.gap,
      pgOnly: extrasPgOnly.gap,
    },
    presence: {
      redisFields: presenceFields.length,
      pgRows: pgPresence.rows.length,
      redisOnly: presenceRedisOnly.gap,
      pgOnly: presencePgOnly.gap,
    },
    repos: {
      redisKnown,
      pgRows: repoRows.rows[0]?.total ?? 0,
      pgStamped: repoRows.rows[0]?.stamped ?? 0,
    },
    residual: sweep.residual,
    safeToCutOver:
      missing.count === 0 &&
      extrasMissing.count === 0 &&
      presenceRedisOnly.count === 0,
  }
}
