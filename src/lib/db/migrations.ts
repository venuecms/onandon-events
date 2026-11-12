// Pure data plus a runner that takes any querier, so the lazy production path,
// the deploy script and the PGlite tests share it — this module must stay free
// of node-only imports.
// Migrations are append-only: never edit a shipped entry, add a new one. The
// runner applies each pending one in its own transaction under an advisory lock.
// The explicit .ts extension is what keeps the graph loadable under plain node.
import { latestEventMs } from '../events/parse.ts'
import type { EventTimes } from '../events/parse.ts'

export type DbRow = Record<string, unknown>

// The least querier a migration needs; satisfied by pg.Pool, pg.PoolClient and
// PGlite alike.
export type DbConn = {
  query: <T extends DbRow = DbRow>(
    text: string,
    values?: unknown[],
  ) => Promise<{ rows: T[] }>
}

// Structural parameter type rather than a pg import.
export function pgClientConn(client: {
  query: (text: string, values?: unknown[]) => Promise<{ rows: unknown[] }>
}): DbConn {
  return {
    query: async <T extends DbRow = DbRow>(
      text: string,
      values?: unknown[],
    ) => {
      const { rows } = await client.query(text, values)
      return { rows: rows as T[] }
    },
  }
}

// `pg_advisory_lock` and its unlock are per-connection, so issuing them through a
// pool would lock one connection and "unlock" another. Single-connection targets
// simply omit `withConn`.
export type DbClient = DbConn & {
  withConn?: <T>(fn: (conn: DbConn) => Promise<T>) => Promise<T>
}

export type Migration = {
  id: number
  name: string
  // One statement per entry: pg's extended protocol and PGlite's parameterized path
  // both take a single statement per query call.
  statements: string[]
}

// Arbitrary but fixed app-wide key for the migration advisory lock.
export const MIGRATION_LOCK_KEY = 972_0001

// Which store lineage a repo's complete walks have been feeding. A rev-skip is
// only sound when the walk that stamped the rev wrote into the store that now
// serves reads, so bumping this forces exactly one full re-walk per repo.
// 3 is the first generation whose walks *remove* as well as upsert, so a
// generation-2 stamp vouches only for what the repo published and never for the
// absence of what it withdrew. 4 is the first whose payloads carry link facets.
// Here rather than in events/store.ts: it is a cross-store schema contract, and
// this module stays importable from plain-node scripts.
export const STORE_GENERATION = 4

// The SQL twin of orderScore/eventTimeMs: the later of ends/starts, falling back
// to createdAt and then the epoch. Beside the schema because the serving-horizon
// reads and the retention DELETE both build on it.
// Deliberately NOT indexed: horizonClause keeps nearly every row precisely
// because the trim deleted the rest, so the planner would never pick an index —
// and an expression index would tax every upsert for a structure nothing scans.
export function orderTsSql(ref: string): string {
  return `coalesce(greatest(${ref}.ends_at, ${ref}.starts_at), ${ref}.created_at, 'epoch'::timestamptz)`
}

// The bounds are the years toISOString renders in the plain 4-digit form; outside
// them it emits the expanded form Postgres rejects, so a record can pass the JS
// ingest gate while its pg row reads as undated.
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

// orderTsSql evaluated in JS. The latest-of-starts/ends-else-createdAt structure
// is latestEventMs, so the two can only differ in the timestamp parser;
// equivalence with the SQL expression is pinned by a PGlite test.
export function pgOrderMs(times: EventTimes): number {
  return latestEventMs(times, pgTsMs) ?? 0
}

export const MIGRATIONS: Migration[] = [
  {
    id: 1,
    name: 'event-store-schema',
    statements: [
      // Keyed the way the network keys records — (did, collection, rkey) — with every
      // column the read paths filter or order on extracted from the payload at write
      // time so it can carry a real index.
      // `search_text` is computed by the write path rather than in SQL: `simple` does
      // not fold accents and `unaccent()` is not IMMUTABLE. It must be the *joined*
      // haystack, since matchesQuery ANDs query tokens over the merged event.
      // `tags` and `artist_names` are stored lowercased (facet identity); the original
      // casing stays in payload. `geo_cells` reuses geoCellsOf.
      `create table if not exists events (
        did text not null,
        collection text not null,
        rkey text not null,
        uri text not null,
        cid text,
        payload jsonb not null,
        name text not null default '',
        starts_at timestamptz,
        ends_at timestamptz,
        created_at timestamptz,
        mode text,
        status text,
        tags text[] not null default '{}',
        locations jsonb not null default '[]'::jsonb,
        artist_names text[] not null default '{}',
        geo_cells text[] not null default '{}',
        source text not null default 'atproto',
        search_text text not null default '',
        search tsvector generated always as (
          to_tsvector('simple', search_text)
        ) stored,
        ingested_at timestamptz not null default now(),
        updated_at timestamptz not null default now(),
        primary key (did, collection, rkey)
      )`,
      // Derivable from the key triple, but it is what most read paths hold.
      `create unique index if not exists events_uri_key on events (uri)`,
      // Undated events sort after every dated one (SORT_TS coalesces NULL to
      // 'infinity'): a raw (starts_at, uri) index would strand NULL rows, since a
      // row-comparison cursor predicate never matches NULL.
      `create index if not exists events_feed_idx
        on events ((coalesce(starts_at, 'infinity'::timestamptz)), uri)`,
      `create index if not exists events_tags_idx on events using gin (tags)`,
      `create index if not exists events_search_idx on events using gin (search)`,
      `create index if not exists events_mode_idx on events (mode)`,
      `create index if not exists events_artists_idx
        on events using gin (artist_names)`,
      `create index if not exists events_geo_idx
        on events using gin (geo_cells)`,

      // Keyed by (did, rkey): a sidecar cannot know which event collection its target
      // lives in, and the pair is unique per repo across collections. Kept out of
      // `events` because the two records land in either order and independently.
      `create table if not exists event_extras (
        did text not null,
        rkey text not null,
        artists jsonb not null default '[]'::jsonb,
        artist_names text[] not null default '{}',
        search_text text not null default '',
        search tsvector generated always as (
          to_tsvector('simple', search_text)
        ) stored,
        updated_at timestamptz not null default now(),
        primary key (did, rkey)
      )`,
      `create index if not exists event_extras_search_idx
        on event_extras using gin (search)`,
      `create index if not exists event_extras_artists_idx
        on event_extras using gin (artist_names)`,

      // One row per known repo — row existence is the membership. Times are epoch
      // milliseconds, matching RepoState verbatim, so the port is a column mapping.
      `create table if not exists repo_state (
        did text primary key,
        pds text,
        pds_at_ms bigint,
        rev text,
        presence_failed boolean not null default false,
        synced_at_ms bigint
      )`,

      // Losing it would silently un-claim every venue page.
      `create table if not exists venue_presence (
        did text primary key,
        record text not null,
        updated_at timestamptz not null default now()
      )`,

      // Operational metadata (cursor stamps, migration markers).
      `create table if not exists meta (
        field text primary key,
        value text not null,
        updated_at timestamptz not null default now()
      )`,
    ],
  },
  {
    id: 2,
    name: 'events-record-text',
    statements: [
      // The record half of the search haystack: with it stored, an extras write
      // recomputes the join in one UPDATE instead of round-tripping the payload to
      // re-tokenize it, which would race any concurrent event upsert.
      `alter table events add column if not exists record_text text not null default ''`,
    ],
  },
  {
    id: 3,
    name: 'events-locations-text',
    statements: [
      // One array entry per field, so a substring match cannot straddle a field
      // boundary. Folded in JS and not SQL lower(), which folds only ASCII under the
      // C-style locales Neon defaults to.
      `alter table events add column if not exists locations_text text[] not null default '{}'`,
    ],
  },
  {
    id: 4,
    name: 'repo-state-generation',
    statements: [
      // NULL marks a pre-Postgres walk, whose rev-skip the pg-served read path must not
      // trust.
      `alter table repo_state add column if not exists gen integer`,
    ],
  },
  {
    id: 5,
    name: 'event-extras-venue-name',
    statements: [
      // Nullable with no default: a row written before this column existed, and a
      // sidecar from a publisher that emits no `venue`, must read the same. Unindexed
      // on purpose — search reaches it through event_extras.search_text.
      `alter table event_extras add column if not exists venue_name text`,
    ],
  },
  {
    id: 6,
    name: 'events-mode-lower-index',
    statements: [
      // The mode filter compares lower(e.mode), which the plain index from migration 1
      // can't serve, and nothing else reads mode by value.
      `drop index if exists events_mode_idx`,
      `create index if not exists events_mode_lower_idx on events (lower(mode))`,
    ],
  },
  {
    id: 7,
    name: 'events-did-feed-index',
    statements: [
      // The For You reads are per-repo or per-scope slices in feed order, which
      // events_feed_idx cannot serve (did isn't its leading column). The coalesce must
      // match SORT_TS exactly, and the column carries the uri tiebreak's collation.
      `create index if not exists events_did_feed_idx
        on events (did, (coalesce(starts_at, 'infinity'::timestamptz)), uri collate "C")`,
    ],
  },
]

async function appliedIds(db: DbConn): Promise<Set<number> | null> {
  try {
    const { rows } = await db.query<{ id: number }>(
      `select id from schema_migrations`,
    )
    return new Set(rows.map((r) => r.id))
  } catch {
    // Table missing (first boot), or the database is unreachable — in which case the
    // slow path below surfaces the real error.
    return null
  }
}

export async function runMigrations(db: DbClient): Promise<void> {
  // Steady-state fast path: once everything is applied, a cold start costs one
  // read.
  // Anything else falls through to the serialized path and re-checks under the
  // lock.
  const applied = await appliedIds(db)
  if (applied && MIGRATIONS.every((m) => applied.has(m.id))) return

  const pinned =
    db.withConn ?? ((fn: (conn: DbConn) => Promise<void>) => fn(db))
  await pinned(async (conn) => {
    // A *transaction-level* advisory lock: session-level lock/unlock as separate
    // autocommit statements would break behind a transaction-pooling proxy, where the
    // unlock no-ops and the lock leaks. It also serializes the CREATE TABLE itself.
    await conn.query(`begin`)
    try {
      await conn.query(`select pg_advisory_xact_lock($1)`, [MIGRATION_LOCK_KEY])
      await conn.query(
        `create table if not exists schema_migrations (
          id integer primary key,
          name text not null,
          applied_at timestamptz not null default now()
        )`,
      )
      // Re-read under the lock: the instance ahead of us may have applied
      const current = new Set(
        (
          await conn.query<{ id: number }>(`select id from schema_migrations`)
        ).rows.map((r) => r.id),
      )
      for (const migration of MIGRATIONS) {
        if (current.has(migration.id)) continue
        for (const statement of migration.statements) {
          await conn.query(statement)
        }
        await conn.query(
          `insert into schema_migrations (id, name) values ($1, $2)`,
          [migration.id, migration.name],
        )
      }
      await conn.query(`commit`)
    } catch (err) {
      try {
        await conn.query(`rollback`)
      } catch {
        // The connection may already be gone; the abort releases the lock and the
      }
      throw err
    }
  })
}
