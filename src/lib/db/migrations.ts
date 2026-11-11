// Checked-in schema migrations for the Postgres event store (VEN-972). Pure data
// plus a runner that takes any querier, so the same code serves the lazy
// production path (src/lib/db/client.ts), the deploy/CLI script
// (scripts/db-migrate.ts) and the PGlite-backed tests — this module must stay
// free of node-only imports.
//
// Migrations are append-only: never edit a shipped entry, add a new one. The
// runner applies each pending migration in its own transaction under an advisory
// lock, so serverless instances waking up after a deploy race safely.
//
// The relative specifier with an explicit .ts extension below is what keeps the
// graph loadable under plain node; node's subpath-imports alias carries none.
import { latestEventMs } from '../events/parse.ts'
import type { EventTimes } from '../events/parse.ts'

export type DbRow = Record<string, unknown>

// The least querier a migration needs; satisfied by pg.Pool, pg.PoolClient,
// and PGlite alike.
export type DbConn = {
  query: <T extends DbRow = DbRow>(
    text: string,
    values?: unknown[],
  ) => Promise<{ rows: T[] }>
}

// Structural parameter type rather than a pg import: this module stays free of
// node-only packages.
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

// A connection source that can additionally pin one connection for the span of a
// callback. `pg_advisory_lock` and its unlock are per-connection, so issuing them
// through a pool — where every query may land on a different socket — would lock
// one connection and "unlock" another. Single-connection targets (PGlite, a bare
// PoolClient) simply omit `withConn`.
export type DbClient = DbConn & {
  withConn?: <T>(fn: (conn: DbConn) => Promise<T>) => Promise<T>
}

export type Migration = {
  id: number
  name: string
  // One statement per entry: PGlite's parameterized path and pg's extended
  // protocol both take a single statement per query call.
  statements: string[]
}

// Arbitrary but fixed app-wide key for the migration advisory lock.
export const MIGRATION_LOCK_KEY = 972_0001

// Which store lineage a repo's complete walks have been feeding. A rev-skip is
// only sound when the walk that stamped the rev wrote into the store that now
// serves reads, so bumping this forces exactly one full re-walk per repo
// (resumable, stalest-first, under the sweep's normal budget).
//
// 1 was the redis-only store, stamped implicitly — an absent `gen` means a
// pre-Postgres walk; 2 is the dual-written store Postgres serves from.
//
// 3 (VEN-982) is the first generation whose walks *remove* as well as upsert. A
// generation-2 stamp was made by an additive walk, so it vouches only for what
// the repo published, never for the absence of what it has since withdrawn or
// re-dated out of the horizon. It costs *two* walks for any repo that holds
// something stale, since a walk that removes reports itself incomplete on purpose.
//
// 4 (VEN-1004) is the first whose payloads carry the description's link facets.
// Nothing about an already-indexed event changes to make its repo due again — the
// facets were in the record all along and only the mapper is new. Additive, so
// one walk per repo settles it.
//
// Lives here rather than in events/store.ts because it is a cross-store schema
// contract (the repo_state.gen column below carries it) and this module stays
// importable from plain-node scripts.
export const STORE_GENERATION = 4

// The by-time clock of the event store — the SQL twin of orderScore/eventTimeMs:
// the later of ends/starts (so a running long event stays live), falling back to
// createdAt for undated records and to the epoch when nothing parses. Defined
// beside the schema because the serving-horizon reads (db/reads.ts) and the
// retention DELETE (db/writes.ts) both build on it, and two hand-copied variants
// would age events out of reads and storage on different clocks.
//
// Deliberately NOT indexed: the retention DELETE's scan is over a table the
// horizon itself bounds, and horizonClause keeps nearly every row precisely
// because the trim deleted the rest, so the planner would never pick an index for
// reads (ordering is on SORT_TS, a different expression). An expression index
// would tax every upsert and break HOT updates for a structure nothing scans.
export function orderTsSql(ref: string): string {
  return `coalesce(greatest(${ref}.ends_at, ${ref}.starts_at), ${ref}.created_at, 'epoch'::timestamptz)`
}

// The JS half of the same clock contract: the epoch ms of a record timestamp
// Postgres can render, or null. The bounds are the years toISOString renders in
// the plain 4-digit form; outside them it emits the expanded form, which Postgres
// rejects — and because Date.parse accepts those expanded years, a record can
// pass the JS ingest gate while its pg row reads as undated (see tsOrNull in
// writes.ts). Lives beside orderTsSql so the two halves cannot drift apart.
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

// orderTsSql evaluated in JS over a record's raw timestamp strings: the epoch-ms
// clock a pg row for this record would sort and trim by. The
// latest-of-starts/ends-else-createdAt structure is latestEventMs — the one the
// JS ingest clock also runs on, so the two cannot fork on structure and only the
// timestamp parser differs; the ?? 0 is the 'epoch'::timestamptz fallback.
// Equivalence with the SQL expression is pinned by a PGlite test.
export function pgOrderMs(times: EventTimes): number {
  return latestEventMs(times, pgTsMs) ?? 0
}

export const MIGRATIONS: Migration[] = [
  {
    id: 1,
    name: 'event-store-schema',
    statements: [
      // The system of record for ingested events, keyed the way the network keys
      // them: a record is (did, collection, rkey), and every column the read
      // paths filter or order on is extracted from the payload at write time so
      // it can carry a real index.
      //
      // `search_text` is computed by the write path (fold-normalized the way
      // src/lib/events/text.ts tokenizes) rather than in SQL: the `simple` config
      // does not fold accents and `unaccent()` is not IMMUTABLE, so app-side
      // folding is the only way a generated column can match the store's
      // "malmo finds Malmö" semantics. It must be the *joined* haystack — record
      // fields plus sidecar artist names — because `matchesQuery` ANDs query
      // tokens over the merged event, so "kali malmo" has to match one row even
      // when "kali" exists only in the sidecar.
      //
      // `tags` and `artist_names` are stored lowercased (facet identity); the
      // original casing stays in payload. `geo_cells` reuses geoCellsOf — one cell
      // per location with coordinates — so the radius read keeps its
      // candidate-superset semantics.
      //
      // Out of scope here on purpose: auth sessions, the social-activity log and
      // the rsvp/post ref keys stay in redis.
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
      // The at:// uri is derivable from the key triple but is what most read
      // paths hold, so it gets its own unique index.
      `create unique index if not exists events_uri_key on events (uri)`,
      // Feed order and its keyset cursor. Undated events sort after every dated
      // event (SORT_TS coalesces NULL to 'infinity'): a raw (starts_at, uri) index
      // would strand NULL rows, since a row-comparison cursor predicate never
      // matches NULL — the exact "missing by construction" class VEN-971 closed.
      // The read path must order and compare on this same coalesce expression for
      // the index to serve it.
      `create index if not exists events_feed_idx
        on events ((coalesce(starts_at, 'infinity'::timestamptz)), uri)`,
      `create index if not exists events_tags_idx on events using gin (tags)`,
      `create index if not exists events_search_idx on events using gin (search)`,
      `create index if not exists events_mode_idx on events (mode)`,
      `create index if not exists events_artists_idx
        on events using gin (artist_names)`,
      `create index if not exists events_geo_idx
        on events using gin (geo_cells)`,

      // Artist sidecar (com.venuecms.event.extras), keyed by (did, rkey) like the
      // redis twin (VEN-847): a sidecar cannot know which event collection its
      // target lives in, and the pair is unique per repo across collections. Kept
      // out of `events` because the two records land in either order and
      // independently. `search_text` carries the fold-normalized artist names so
      // text search can cover sidecar-only artists, the gap the redis prefix index
      // could never close. `artist_names` here is the sidecar half of the artist
      // facet union (VEN-838/847); the record half lives on events.artist_names,
      // and a facet query ORs the two.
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

      // Per-repo ingest state: one row per known repo (row existence is the
      // membership the redis REPOS_KEY set tracked), with the cached PDS
      // resolution, the rev of the last complete walk, and the last-synced stamp.
      // Times are epoch milliseconds, matching RepoState verbatim, so the port is
      // a column mapping rather than a unit conversion.
      `create table if not exists repo_state (
        did text primary key,
        pds text,
        pds_at_ms bigint,
        rev text,
        presence_failed boolean not null default false,
        synced_at_ms bigint
      )`,

      // Public read mirror of a venue's self-declared presence record (VEN-833).
      // Losing it would silently un-claim every venue page. Value is the
      // serialized record, exactly as the redis hash stored it.
      `create table if not exists venue_presence (
        did text primary key,
        record text not null,
        updated_at timestamptz not null default now()
      )`,

      // Operational metadata (cursor stamps, migration markers), the redis
      // META_KEY hash as a two-column table.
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
      // The record half of the search haystack, persisted beside the joined
      // search_text (VEN-972 stage 2). The sidecar can change after the event row
      // is written; with the record half stored, an extras write recomputes the
      // join in one UPDATE instead of round-tripping the payload to re-tokenize it
      // in JS, which would race any concurrent event upsert.
      `alter table events add column if not exists record_text text not null default ''`,
    ],
  },
  {
    id: 3,
    name: 'events-locations-text',
    statements: [
      // The location filter's haystack: the locationText fields of every location,
      // lowercased in JS at write time — one array entry per field so a substring
      // match cannot straddle a field boundary. Folded in JS and not SQL lower(),
      // because the database locale folds only ASCII under the C-style locales Neon
      // defaults to, while filterEvents folds full Unicode.
      `alter table events add column if not exists locations_text text[] not null default '{}'`,
    ],
  },
  {
    id: 4,
    name: 'repo-state-generation',
    statements: [
      // STORE_GENERATION (above): which store lineage the repo's last complete
      // walk fed. NULL marks a pre-Postgres walk, whose rev-skip the pg-served
      // read path must not trust.
      `alter table repo_state add column if not exists gen integer`,
    ],
  },
  {
    id: 5,
    name: 'event-extras-venue-name',
    statements: [
      // The venue that put the event on, off the sidecar (VEN-1027). Nullable with
      // no default: a row written before this column existed, and a sidecar from a
      // publisher that emits no `venue`, must read the same — "this event names no
      // venue" — rather than an empty string the display rule would special-case.
      // Unindexed on purpose: it is a display line, and the search path reaches it
      // through the already-GIN-indexed event_extras.search_text.
      `alter table event_extras add column if not exists venue_name text`,
    ],
  },
  {
    id: 6,
    name: 'events-mode-lower-index',
    statements: [
      // The mode filter compares lower(e.mode), which the plain index from
      // migration 1 can't serve, and nothing else reads mode by value.
      `drop index if exists events_mode_idx`,
      `create index if not exists events_mode_lower_idx on events (lower(mode))`,
    ],
  },
  {
    id: 7,
    name: 'events-did-feed-index',
    statements: [
      // The For You reads are per-repo or per-scope slices in feed order —
      // `did = …` plus a range or sort on SORT_TS — which events_feed_idx
      // cannot serve (did isn't its leading column) and the primary key can
      // only serve unordered (its second column is collection). The coalesce
      // must match SORT_TS exactly, and the uri tiebreak compares in byte
      // order everywhere, so the column carries the same collation.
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
    // Table missing (first boot), or the database is unreachable — in which case
    // the slow path below surfaces the real error instead of this read guessing.
    return null
  }
}

// Applies every migration not yet recorded in schema_migrations. Safe to run
// concurrently from many instances and safe to re-run any number of times.
export async function runMigrations(db: DbClient): Promise<void> {
  // Steady-state fast path: once everything is applied, a cold start costs one
  // read — no lock, no DDL. Every instance that sees work (or no table) falls
  // through to the serialized path and re-checks under the lock.
  const applied = await appliedIds(db)
  if (applied && MIGRATIONS.every((m) => applied.has(m.id))) return

  const pinned =
    db.withConn ?? ((fn: (conn: DbConn) => Promise<void>) => fn(db))
  await pinned(async (conn) => {
    // One transaction holding a *transaction-level* advisory lock. Session-level
    // lock/unlock as separate autocommit statements would break behind a
    // transaction-pooling proxy (Neon's pooled endpoint): each statement can land
    // on a different backend, so the unlock no-ops and the lock leaks, blocking
    // every later deploy. pg_advisory_xact_lock releases itself at commit,
    // rollback or connection death, and it serializes the CREATE TABLE itself, so
    // two instances racing first boot cannot trip the IF NOT EXISTS race.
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
      // everything while we waited.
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
        // transaction either way.
      }
      throw err
    }
  })
}
