// Checked-in schema migrations for the Postgres event store (VEN-972), the
// replacement for the hand-rolled redis keyspace in src/lib/events/store.ts.
// Pure data + a runner that takes any querier, so the same code serves the
// lazy production path (src/lib/db/client.ts), the deploy/CLI script
// (scripts/db-migrate.ts), and the PGlite-backed tests — this module must
// stay free of node-only imports.
//
// Migrations are append-only: never edit a shipped entry, add a new one. The
// runner applies each pending migration in its own transaction (Postgres DDL
// is transactional) under an advisory lock, so concurrent serverless
// instances waking up after a deploy race safely — one applies, the rest see
// it recorded and skip.
//
// The one import is the pure, type-only-importing parse module — the clock
// structure shared with the JS ingest gate — which keeps the whole graph
// loadable under plain node (relative specifier with an explicit .ts
// extension for exactly that; node's subpath-imports alias carries none).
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

// The DbConn view of a connected pg.Client, for the plain-node migrate
// script. Structural parameter type rather than a pg import: this module
// stays free of node-only packages.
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

// A connection source that can additionally pin one connection for the span
// of a callback. The runner needs that pinning: `pg_advisory_lock` and its
// unlock are per-connection, so issuing them through a pool — where every
// query may land on a different socket — would lock one connection and
// "unlock" another. Single-connection targets (PGlite, a bare PoolClient)
// simply omit `withConn`.
export type DbClient = DbConn & {
  withConn?: <T>(fn: (conn: DbConn) => Promise<T>) => Promise<T>
}

export type Migration = {
  id: number
  name: string
  // One statement per entry: PGlite's parameterized path and pg's extended
  // protocol both take a single statement per query call, so multi-statement
  // strings are the one shape that works in neither test nor production.
  statements: string[]
}

// Arbitrary but fixed app-wide key for the migration advisory lock.
export const MIGRATION_LOCK_KEY = 972_0001

// Which store lineage a repo's complete walks have been feeding. A rev-skip
// is only sound when the walk that stamped the rev wrote into the store that
// now serves reads: Postgres only holds what the stage-2 dual-write has seen,
// so a repo whose last complete walk predates it has events in redis alone —
// and the rev-skip would hide them from the pg-served read path forever.
// Bumping this constant forces exactly one full re-walk per repo (resumable,
// stalest-first, under the sweep's normal budget), after which the skip is
// trusted again. Generation 1 was the redis-only store (stamped implicitly —
// an absent `gen` means a pre-Postgres walk); 2 is the dual-written store
// Postgres serves from.
//
// 3 (VEN-982) is the first generation whose walks *remove* as well as upsert.
// Every rev a generation-2 walk stamped was stamped by an additive one, so it
// vouches only for the events that repo published — never for the absence of
// the ones it has since withdrawn or re-dated out of the horizon. Those
// stamps would rev-skip the first walk able to notice, leaving today's stale
// events indexed until each one's own date ages past the horizon. The bump is
// the mechanism that exists for precisely this: a full re-walk per repo, with
// the reconcile running on all of them. Unlike the generation-2 repave this
// costs *two* walks for any repo that turns out to hold something stale — a
// walk that removes reports itself incomplete on purpose (see backfillRepo),
// so it is the second that stamps generation 3.
//
// 4 (VEN-1004) is the first generation whose payloads carry the description's
// link facets. Nothing about an already-indexed event changes to make a repo
// due again — the facets were in the record all along and only the mapper is
// new — so without a bump the links stay invisible on every event already
// indexed, until its publisher happens to edit it. This is the same situation
// the constant exists for: a payload-shape change that the rev cannot see.
// Additive, so one walk per repo settles it (unlike generation 3).
//
// 5 is the first generation whose events carry tags published as richtext tag
// facets, alongside the top-level `tags` array. Same situation as generation 4:
// the facets were in the records all along and only the mapper is new, so
// without a bump those tags stay missing from every event already indexed.
// Additive, so one walk per repo settles it.
//
// Lives here, not in events/store.ts (which only carries a pointer comment),
// because it is a cross-store schema contract — the repo_state.gen column
// below carries it — and this module stays importable from plain-node
// scripts, which store.ts's server-only marker forbids.
export const STORE_GENERATION = 5

// The by-time clock of the event store — the SQL twin of orderScore/
// eventTimeMs in src/lib/events: the later of ends/starts (so a running
// long event stays live), falling back to createdAt for undated records,
// and to the epoch (orderScore's 0, "oldest") when nothing parses. Defined
// beside the schema because it is the store's one horizon clock: the
// serving-horizon reads (db/reads.ts) and the retention DELETE
// (db/writes.ts) both build on it, and two hand-copied variants drifting
// apart would age events out of reads and storage on different clocks.
//
// Deliberately NOT indexed: the retention DELETE's scan is over a table the
// horizon itself bounds (~a month of events, milliseconds once per sweep),
// and horizonClause keeps nearly every row precisely because the trim
// deleted the rest, so the planner would never pick the index for reads
// (ordering is on SORT_TS, a different expression). An expression index
// would tax every upsert and break HOT updates on ends_at/created_at for a
// structure nothing scans — measure first.
export function orderTsSql(ref: string): string {
  return `coalesce(greatest(${ref}.ends_at, ${ref}.starts_at), ${ref}.created_at, 'epoch'::timestamptz)`
}

// The JS half of the same clock contract: the epoch ms of a record timestamp
// Postgres can render, or null. The bounds are the years toISOString renders
// in the plain 4-digit form: outside them it emits the expanded form
// ('+010000-…', '-000001-…'), which Postgres rejects ("time zone displacement
// out of range") — and because JS Date.parse accepts those expanded years, a
// record can pass the JS ingest gate while its pg row reads as undated (see
// tsOrNull in writes.ts). Lives beside orderTsSql so the two halves of "what
// clock does the pg store run on" cannot drift apart, in a module the
// migrate script can load under plain node.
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

// orderTsSql evaluated in JS over a record's raw timestamp strings: the
// epoch-ms clock a pg row for this record would sort and trim by. The
// latest-of-starts/ends-else-createdAt structure is latestEventMs — the one
// the JS ingest clock (eventTimeMs) also runs on, so the two JS clocks
// cannot fork on structure and only the timestamp parser differs; the ?? 0
// is the literal 'epoch'::timestamptz fallback. Its equivalence with the SQL
// expression is pinned by a PGlite test in writes.test.ts.
export function pgOrderMs(times: EventTimes): number {
  return latestEventMs(times, pgTsMs) ?? 0
}

export const MIGRATIONS: Migration[] = [
  {
    id: 1,
    name: 'event-store-schema',
    statements: [
      // The system of record for ingested events, keyed the way the network
      // keys them: a record is (did, collection, rkey), and every column the
      // read paths filter or order on is extracted from the payload at write
      // time so it can carry a real index — the job the hand-maintained
      // redis sets used to do.
      //
      // `search_text` is computed by the write path (fold-normalized the way
      // src/lib/events/text.ts tokenizes: NFKD, diacritics stripped,
      // lowercase) rather than in SQL: the `simple` config does not fold
      // accents and `unaccent()` is not IMMUTABLE, so app-side folding is
      // the only way a generated column can match the store's established
      // "malmo finds Malmö" semantics. Descriptions come back into the
      // haystack here — the redis store had to drop them because prefix
      // fan-out priced them out (VEN-971); a tsvector does not.
      //
      // It must be the *joined* haystack — record fields plus sidecar artist
      // names — because `matchesQuery` ANDs query tokens over the merged
      // event, so "kali malmo" has to match one row even when "kali" exists
      // only in the sidecar. The write path maintains that on both legs
      // (upsertEvents already reads the sidecar for the artist facet;
      // upsertExtras updates its target rows' search_text), which is what
      // finally closes the sidecar-only artist search gap text.ts documents.
      //
      // `tags` and `artist_names` are stored lowercased (facet identity, as
      // the redis tagKey/artistKey were); original casing stays in payload.
      // `geo_cells` reuses geoCellsOf from src/lib/events/geo.ts — one cell
      // per location with coordinates — so the radius read keeps its
      // candidate-superset semantics (cells && covering cells, then the
      // exact distance check in filter.ts).
      //
      // Out of scope here on purpose: auth sessions, the social-activity
      // log, and the rsvp/post ref keys stay in redis — they are small,
      // hot, bounded, and cache-shaped; VEN-972 replaces the *event*
      // keyspace.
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
      // Feed order and its keyset cursor. Undated events sort after every
      // dated event (SORT_TS coalesces NULL to 'infinity'): a raw
      // (starts_at, uri) index would strand NULL rows —
      // a row-comparison cursor predicate never matches NULL, so undated
      // events would exist in the store yet be unreachable by pagination,
      // the exact "missing by construction" class VEN-971 closed. The read
      // path must order and compare on this same coalesce expression for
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

      // Artist sidecar (com.venuecms.event.extras), keyed by (did, rkey)
      // like the redis twin (VEN-847): a sidecar cannot know which event
      // collection its target lives in, and the pair is unique per repo
      // across collections. Kept out of `events` because the two records
      // land in either order and independently. `search_text` carries the
      // fold-normalized artist names so text search can cover sidecar-only
      // artists — the gap the redis prefix index could never close (the
      // record payload never carries artists, so `eventPrefixes` could not
      // see them).
      // `artist_names` here is the sidecar half of the artist facet union
      // (store.ts keeps the facet as record ∪ sidecar credits, VEN-838/847);
      // the record half lives on events.artist_names, and a facet query ORs
      // the two. Both lowercased, both GIN-indexed.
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
      // resolution, the rev of the last complete listRecords walk, and the
      // last-synced stamp folded in from their three separate redis hashes.
      // Times are epoch milliseconds, matching the RepoState type verbatim
      // so the port is a column mapping, not a unit conversion.
      `create table if not exists repo_state (
        did text primary key,
        pds text,
        pds_at_ms bigint,
        rev text,
        presence_failed boolean not null default false,
        synced_at_ms bigint
      )`,

      // Public read mirror of a venue's self-declared presence record
      // (VEN-833). Part of the event keyspace the cutover drops from redis,
      // so it needs a home here: losing it would silently un-claim every
      // venue page. Value is the serialized record, exactly as the redis
      // hash stored it.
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
      // search_text (VEN-972 stage 2). The join rule is record tokens +
      // sidecar tokens, and the sidecar can change after the event row is
      // written; with the record half stored, an extras write recomputes the
      // join in one UPDATE instead of round-tripping the payload to
      // re-tokenize it in JS — which would race any concurrent event upsert
      // and duplicate the tokenizer across two call sites.
      `alter table events add column if not exists record_text text not null default ''`,
    ],
  },
  {
    id: 3,
    name: 'events-locations-text',
    statements: [
      // The location filter's haystack: the locationText fields of every
      // location, lowercased in JS at write time — one array entry per field
      // so a substring match cannot straddle a field boundary. Folded in JS
      // (not SQL lower()) because the database locale folds only ASCII under
      // the C-style locales Neon defaults to, while the JS leg's filterEvents
      // folds full Unicode: a 'malmö' filter must match 'Malmö' on both legs.
      `alter table events add column if not exists locations_text text[] not null default '{}'`,
    ],
  },
  {
    id: 4,
    name: 'repo-state-generation',
    statements: [
      // STORE_GENERATION (above): which store lineage the repo's last
      // complete walk fed. NULL marks a pre-Postgres walk, whose rev-skip
      // must not be trusted by the pg-served read path.
      `alter table repo_state add column if not exists gen integer`,
    ],
  },
  {
    id: 5,
    name: 'event-extras-venue-name',
    statements: [
      // The venue that put the event on, off the sidecar (VEN-1027). Nullable
      // with no default: a row written before this column existed, and a
      // sidecar from a publisher that emits no `venue`, must read the same —
      // "this event names no venue" — rather than an empty string that the
      // display rule would have to special-case.
      //
      // Unindexed on purpose: it is a display line, and the search path
      // reaches it through event_extras.search_text, which is already GIN
      // indexed.
      `alter table event_extras add column if not exists venue_name text`,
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
    // Table missing (first boot) — or the database is unreachable, in which
    // case the slow path below surfaces the real error instead of this read
    // guessing at it.
    return null
  }
}

// Applies every migration not yet recorded in schema_migrations. Safe to run
// concurrently from many instances and safe to re-run any number of times.
export async function runMigrations(db: DbClient): Promise<void> {
  // Steady-state fast path: once everything is applied, a cold start costs
  // one read — no lock, no DDL. Every instance that sees work (or no table)
  // falls through to the serialized path and re-checks under the lock.
  const applied = await appliedIds(db)
  if (applied && MIGRATIONS.every((m) => applied.has(m.id))) return

  const pinned =
    db.withConn ?? ((fn: (conn: DbConn) => Promise<void>) => fn(db))
  await pinned(async (conn) => {
    // Everything happens inside one transaction holding a *transaction-level*
    // advisory lock. Session-level lock/unlock as separate autocommit
    // statements would break behind a transaction-pooling proxy (Neon's
    // pooled endpoint): each statement can land on a different server
    // backend, so the unlock no-ops and the lock leaks, blocking every later
    // deploy. A transaction pins one backend even under that pooling, and
    // pg_advisory_xact_lock releases itself at commit, rollback, or
    // connection death — there is no leak path. It also serializes the
    // CREATE TABLE itself, so two instances racing first boot cannot trip
    // the IF NOT EXISTS race on the catalog.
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
      // Re-read under the lock: the instance that was ahead of us may have
      // applied everything while we waited.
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
        // The connection may already be gone; the abort releases the lock
        // and the transaction either way.
      }
      throw err
    }
  })
}
