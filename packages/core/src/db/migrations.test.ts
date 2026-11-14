import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearDbSeam, installDbSeam, pgliteDb } from '../test/pglite.ts'
import { MIGRATIONS, runMigrations } from './migrations.ts'
import type { DbClient } from './migrations.ts'
import type { getDb as GetDb } from './client.ts'

// Real SQL against a real (WASM) Postgres: the schema's constraints, upsert
// conflict targets, generated tsvector columns, and the migration runner all
// behave here exactly as they will on Neon — no fake to drift.

let lite: PGlite

beforeEach(() => {
  lite = new PGlite()
})

afterEach(async () => {
  await lite.close()
})

describe('runMigrations', () => {
  it('indexes the lower(mode) expression the mode filter reads', async () => {
    const db = pgliteDb(lite)
    await runMigrations(db)
    const { rows } = await db.query<{ indexname: string; indexdef: string }>(
      `select indexname, indexdef from pg_indexes
       where tablename = 'events' and indexname like 'events_mode%'`,
    )
    expect(rows.map((r) => r.indexname)).toEqual(['events_mode_lower_idx'])
    expect(rows[0].indexdef).toContain('lower(mode)')
  })

  it('applies every migration and records each exactly once', async () => {
    const db = pgliteDb(lite)
    await runMigrations(db)
    const { rows } = await db.query<{ id: number; name: string }>(
      `select id, name from schema_migrations order by id`,
    )
    expect(rows).toEqual(MIGRATIONS.map((m) => ({ id: m.id, name: m.name })))
  })

  it('is idempotent: a second run applies nothing and changes nothing', async () => {
    const db = pgliteDb(lite)
    await runMigrations(db)
    const before = await db.query<{ id: number; applied_at: string }>(
      `select id, applied_at::text as applied_at from schema_migrations order by id`,
    )
    await runMigrations(db)
    const after = await db.query<{ id: number; applied_at: string }>(
      `select id, applied_at::text as applied_at from schema_migrations order by id`,
    )
    expect(after.rows).toEqual(before.rows)
  })

  it('answers the fully-migrated steady state with a single read', async () => {
    const inner = pgliteDb(lite)
    await runMigrations(inner)
    let queries = 0
    const counting: DbClient = {
      query: async (text, values) => {
        queries += 1
        return inner.query(text, values)
      },
    }
    await runMigrations(counting)
    // The fast path: one applied-check, no lock, no transaction. This is the
    // cost every serverless cold start pays on its first request.
    expect(queries).toBe(1)
  })
})

describe('event store schema', () => {
  let db: DbClient

  beforeEach(async () => {
    db = pgliteDb(lite)
    await runMigrations(db)
  })

  const KEY = {
    did: 'did:plc:test',
    collection: 'community.lexicon.calendar.event',
    rkey: 'rk1',
  }
  const URI = `at://${KEY.did}/${KEY.collection}/${KEY.rkey}`

  function uriOf(rkey: string): string {
    return `at://${KEY.did}/${KEY.collection}/${rkey}`
  }

  async function insertEvent(
    overrides: Partial<Record<string, unknown>> = {},
  ): Promise<void> {
    const row = {
      ...KEY,
      uri: URI,
      payload: { name: 'Event' },
      name: 'Event',
      starts_at: '2026-11-05T20:00:00.000Z' as string | null,
      tags: ['ambient'],
      artist_names: [] as string[],
      geo_cells: [] as string[],
      search_text: 'event ambient kali malone malmo drone organ recital',
      ...overrides,
    }
    await db.query(
      `insert into events
         (did, collection, rkey, uri, payload, name, starts_at, tags,
          artist_names, geo_cells, search_text)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       on conflict (did, collection, rkey) do update set
         payload = excluded.payload,
         name = excluded.name,
         starts_at = excluded.starts_at,
         tags = excluded.tags,
         artist_names = excluded.artist_names,
         geo_cells = excluded.geo_cells,
         search_text = excluded.search_text,
         updated_at = now()`,
      [
        row.did,
        row.collection,
        row.rkey,
        row.uri,
        JSON.stringify(row.payload),
        row.name,
        row.starts_at,
        row.tags,
        row.artist_names,
        row.geo_cells,
        row.search_text,
      ],
    )
  }

  // The one text-search query shape the store will use, centralized so the
  // contract (simple config, prefix syntax) lives in one place.
  async function searchHits(
    table: 'events' | 'event_extras',
    column: 'uri' | 'did',
    term: string,
  ): Promise<string[]> {
    const { rows } = await db.query<Record<string, string>>(
      `select ${column} from ${table} where search @@ to_tsquery('simple', $1)`,
      [term],
    )
    return rows.map((r) => r[column])
  }

  it('upserts on the (did, collection, rkey) key instead of duplicating', async () => {
    await insertEvent()
    await insertEvent({ name: 'Renamed', search_text: 'renamed' })
    const { rows } = await db.query<{ count: string }>(
      `select count(*)::text as count from events`,
    )
    expect(rows[0].count).toBe('1')
    const named = await db.query<{ name: string }>(
      `select name from events where uri = $1`,
      [URI],
    )
    expect(named.rows[0].name).toBe('Renamed')
  })

  it('rejects a second row claiming the same uri', async () => {
    await insertEvent()
    await expect(insertEvent({ rkey: 'rk2' })).rejects.toThrow(/events_uri_key/)
  })

  it('answers prefix text search from the generated tsvector', async () => {
    await insertEvent()
    expect(await searchHits('events', 'uri', 'kal:*')).toEqual([URI])
    expect(await searchHits('events', 'uri', 'rlin:*')).toEqual([])
  })

  it('recomputes the tsvector when search_text changes', async () => {
    await insertEvent()
    await insertEvent({ search_text: 'completely different haystack' })
    expect(await searchHits('events', 'uri', 'kali')).toEqual([])
    expect(await searchHits('events', 'uri', 'haystack')).toEqual([URI])
  })

  it('filters on the tags array', async () => {
    await insertEvent()
    await insertEvent({ rkey: 'rk2', uri: uriOf('rk2'), tags: ['noise'] })
    const { rows } = await db.query<{ uri: string }>(
      `select uri from events where $1 = any(tags) order by uri`,
      ['ambient'],
    )
    expect(rows.map((r) => r.uri)).toEqual([URI])
  })

  it('keyset-paginates undated events after the dated run via the coalesce sentinel', async () => {
    await insertEvent({ rkey: 'rk1', uri: uriOf('rk1') })
    await insertEvent({
      rkey: 'rk2',
      uri: uriOf('rk2'),
      starts_at: '2026-11-06T20:00:00.000Z',
    })
    await insertEvent({ rkey: 'rk3', uri: uriOf('rk3'), starts_at: null })
    const page = async (t: string, uri: string) =>
      db.query<{ uri: string }>(
        `select uri from events
         where (coalesce(starts_at, 'infinity'::timestamptz), uri)
             > ($1::timestamptz, $2)
         order by coalesce(starts_at, 'infinity'::timestamptz), uri`,
        [t, uri],
      )
    // Cursor sitting on the last dated event must still reach the undated
    // row — with a raw (starts_at, uri) comparison the NULL row would be
    // unreachable from any cursor, VEN-971's "missing by construction".
    const afterDated = await page('2026-11-06T20:00:00.000Z', uriOf('rk2'))
    expect(afterDated.rows.map((r) => r.uri)).toEqual([uriOf('rk3')])
    // And a cursor inside the undated run is expressible too.
    const afterUndated = await page('infinity', uriOf('rk3'))
    expect(afterUndated.rows).toEqual([])
  })

  it('matches geo cells by array overlap', async () => {
    await insertEvent({ geo_cells: ['52.5:13.4', '52.5:13.3'] })
    await insertEvent({
      rkey: 'rk2',
      uri: uriOf('rk2'),
      geo_cells: ['59.3:18.1'],
    })
    const { rows } = await db.query<{ uri: string }>(
      `select uri from events where geo_cells && $1::text[] order by uri`,
      [['52.5:13.4', '52.4:13.4']],
    )
    expect(rows.map((r) => r.uri)).toEqual([URI])
  })

  it('answers the artist facet as the union of record and sidecar credits', async () => {
    // Record-half only: a locally-authored event carrying its own credits.
    await insertEvent({ artist_names: ['kali malone'] })
    // Sidecar-half only: an atproto event whose credits live in extras.
    await insertEvent({ rkey: 'rk2', uri: uriOf('rk2') })
    await db.query(
      `insert into event_extras (did, rkey, artists, artist_names, search_text)
       values ($1, $2, $3, $4, $5)`,
      [
        KEY.did,
        'rk2',
        JSON.stringify([{ name: 'Kali Malone', order: 0 }]),
        ['kali malone'],
        'kali malone',
      ],
    )
    const { rows } = await db.query<{ uri: string }>(
      `select e.uri from events e
       where $1 = any(e.artist_names)
          or exists (
            select 1 from event_extras x
            where x.did = e.did and x.rkey = e.rkey
              and $1 = any(x.artist_names)
          )
       order by e.uri`,
      ['kali malone'],
    )
    expect(rows.map((r) => r.uri)).toEqual([uriOf('rk1'), uriOf('rk2')])
  })

  it('round-trips the extras sidecar on its (did, rkey) key', async () => {
    const artists = [{ name: 'Kali Malone', order: 0 }]
    const upsert = async () =>
      db.query(
        `insert into event_extras (did, rkey, artists, artist_names, search_text)
         values ($1, $2, $3, $4, $5)
         on conflict (did, rkey) do update set
           artists = excluded.artists,
           artist_names = excluded.artist_names,
           search_text = excluded.search_text,
           updated_at = now()`,
        [
          KEY.did,
          KEY.rkey,
          JSON.stringify(artists),
          ['kali malone'],
          'kali malone',
        ],
      )
    await upsert()
    await upsert()
    const { rows } = await db.query<{ artists: unknown }>(
      `select artists from event_extras where did = $1 and rkey = $2`,
      [KEY.did, KEY.rkey],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].artists).toEqual(artists)
    expect(await searchHits('event_extras', 'did', 'malo:*')).toEqual([KEY.did])
  })

  it('adds the sidecar venue name to a table that predates it', async () => {
    // The column arrives by `alter table` on an existing event_extras
    // (VEN-1027), so a row written before it must read as naming no venue —
    // not as an empty string, which the display rule would have to undo.
    await db.query(
      `insert into event_extras (did, rkey, artists, artist_names, search_text)
       values ($1, $2, '[]'::jsonb, '{}', '')`,
      [KEY.did, 'pre-venue'],
    )
    const { rows } = await db.query<{ venue_name: string | null }>(
      `select venue_name from event_extras where did = $1 and rkey = $2`,
      [KEY.did, 'pre-venue'],
    )
    expect(rows).toEqual([{ venue_name: null }])
  })

  it('round-trips repo state with millisecond stamps intact', async () => {
    const syncedAt = 1_761_900_000_123
    await db.query(
      `insert into repo_state (did, pds, pds_at_ms, rev, synced_at_ms)
       values ($1, $2, $3, $4, $5)
       on conflict (did) do update set
         pds = excluded.pds,
         pds_at_ms = excluded.pds_at_ms,
         rev = excluded.rev,
         synced_at_ms = excluded.synced_at_ms`,
      [KEY.did, 'https://pds.example', syncedAt - 5, '3lz2abc', syncedAt],
    )
    const { rows } = await db.query<{
      pds: string
      pds_at_ms: string | number
      synced_at_ms: string | number
      presence_failed: boolean
    }>(`select pds, pds_at_ms, synced_at_ms, presence_failed from repo_state`)
    expect(rows[0].pds).toBe('https://pds.example')
    // bigint comes back as a string from pg's default parser; either way the
    // numeric value must survive exactly.
    expect(Number(rows[0].synced_at_ms)).toBe(syncedAt)
    expect(Number(rows[0].pds_at_ms)).toBe(syncedAt - 5)
    expect(rows[0].presence_failed).toBe(false)
  })

  it('round-trips the venue presence mirror', async () => {
    const record = JSON.stringify({ name: 'Atonal' })
    await db.query(
      `insert into venue_presence (did, record) values ($1, $2)
       on conflict (did) do update set record = excluded.record, updated_at = now()`,
      [KEY.did, record],
    )
    const { rows } = await db.query<{ record: string }>(
      `select record from venue_presence where did = $1`,
      [KEY.did],
    )
    expect(rows).toEqual([{ record }])
    await db.query(`delete from venue_presence where did = $1`, [KEY.did])
    const gone = await db.query(`select 1 from venue_presence where did = $1`, [
      KEY.did,
    ])
    expect(gone.rows).toEqual([])
  })

  it('round-trips meta fields', async () => {
    const set = async (value: string) =>
      db.query(
        `insert into meta (field, value) values ($1, $2)
         on conflict (field) do update set value = excluded.value, updated_at = now()`,
        ['jetstreamCursor', value],
      )
    await set('100')
    await set('200')
    const { rows } = await db.query<{ value: string }>(
      `select value from meta where field = $1`,
      ['jetstreamCursor'],
    )
    expect(rows).toEqual([{ value: '200' }])
  })
})

describe('getDb', () => {
  async function freshClientModule(): Promise<{ getDb: typeof GetDb }> {
    vi.resetModules()
    return import('./client.ts')
  }

  beforeEach(() => {
    vi.unstubAllEnvs()
    clearDbSeam()
  })

  afterEach(clearDbSeam)

  it('returns null when DATABASE_URL is unset and nothing is injected', async () => {
    vi.stubEnv('DATABASE_URL', '')
    const { getDb } = await freshClientModule()
    expect(await getDb()).toBeNull()
  })

  it('serves the injected client and migrates it before first use', async () => {
    installDbSeam(pgliteDb(lite))
    const { getDb } = await freshClientModule()
    const db = await getDb()
    expect(db).not.toBeNull()
    // The migration ran lazily: the schema is queryable with no explicit
    // runMigrations call in sight.
    const { rows } = await db!.query<{ count: string }>(
      `select count(*)::text as count from events`,
    )
    expect(rows[0].count).toBe('0')
  })

  it('migrates once per process across repeated calls', async () => {
    let queries = 0
    const inner = pgliteDb(lite)
    const counting: DbClient = {
      query: async (text, values) => {
        queries += 1
        return inner.query(text, values)
      },
    }
    installDbSeam(counting)
    const { getDb } = await freshClientModule()
    await getDb()
    const afterFirst = queries
    await getDb()
    // Only the migration pass touches the connection here, so a second call
    // adding zero queries proves the stamp held.
    expect(queries).toBe(afterFirst)
  })
})
