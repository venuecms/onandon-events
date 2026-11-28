import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TEST_EVENT_COLLECTION, makeTestEvent } from '../test/event.ts'
import { pgliteDb } from '../test/pglite.ts'
import { atUri } from '../events/parse.ts'
import { applyMigrations } from '../test/migrations.ts'
import {
  pgAddKnownRepos,
  pgDeleteEvent,
  pgDeleteExtras,
  pgDeleteVenuePresence,
  pgMarkRepoSynced,
  pgSetEventCid,
  pgSetMeta,
  pgSetRepoState,
  pgSetVenuePresence,
  pgTrimEvents,
  pgUpsertEvents,
  pgUpsertExtras,
} from './writes.ts'
import type { DbClient, DbRow } from './schema.ts'
import type { VenueEvent } from '../events/types.ts'

// The SQL write path against a real (WASM) Postgres — the exact statements
// production runs, including the generated tsvector the reads will search.

let lite: PGlite
let db: DbClient

beforeEach(async () => {
  lite = new PGlite()
  db = pgliteDb(lite)
  await applyMigrations(lite)
})

afterEach(async () => {
  await lite.close()
})

const DID = 'did:plc:writer'

function uriOf(rkey: string, collection = TEST_EVENT_COLLECTION): string {
  return atUri(DID, collection, rkey)
}

function makeEvent(overrides: Partial<VenueEvent> = {}): VenueEvent {
  return makeTestEvent(DID, overrides.rkey ?? 'rk1', {
    name: 'Organ Recital',
    startsAt: '2026-11-05T20:00:00.000Z',
    ...overrides,
  })
}

async function searchUris(term: string): Promise<string[]> {
  const { rows } = await db.query<{ uri: string }>(
    `select uri from events where search @@ to_tsquery('simple', $1) order by uri`,
    [term],
  )
  return rows.map((r) => r.uri)
}

async function eventRow(uri: string): Promise<DbRow | undefined> {
  const { rows } = await db.query(`select * from events where uri = $1`, [uri])
  return rows[0]
}

describe('pgUpsertEvents', () => {
  it('extracts every indexed column from the payload', async () => {
    await pgUpsertEvents(db, [
      makeEvent({
        cid: 'bafycid1',
        description: 'Drone music in the cathedral',
        mode: 'inperson',
        status: 'scheduled',
        endsAt: '2026-11-05T23:00:00.000Z',
        tags: ['Ambient', 'ambient', 'Drone'],
        locations: [
          {
            name: 'Sankt Johannes',
            locality: 'Malmö',
            latitude: '55.6',
            longitude: '13.0',
          },
        ],
        artists: [{ name: 'Kali Malone', order: 0 }],
      }),
    ])
    const row = await eventRow(uriOf('rk1'))
    expect(row).toMatchObject({
      did: DID,
      collection: TEST_EVENT_COLLECTION,
      rkey: 'rk1',
      // The cid column is the recovered-only sidecar; the inline cid travels
      // in the payload (see the cid test below).
      cid: null,
      name: 'Organ Recital',
      mode: 'inperson',
      status: 'scheduled',
      source: 'atproto',
    })
    // Facet identities are lowercased and deduped; geo cells come from
    // geoCellsOf over the coordinate-bearing locations.
    expect(row?.tags).toEqual(['ambient', 'drone'])
    expect(row?.artist_names).toEqual(['kali malone'])
    expect(row?.geo_cells).toEqual(['145:193'])
    expect(new Date(row?.starts_at as string).toISOString()).toBe(
      '2026-11-05T20:00:00.000Z',
    )
    expect(new Date(row?.ends_at as string).toISOString()).toBe(
      '2026-11-05T23:00:00.000Z',
    )
    // The payload round-trips as the full VenueEvent.
    expect((row?.payload as VenueEvent).name).toBe('Organ Recital')
  })

  it('searches descriptions and folds diacritics', async () => {
    await pgUpsertEvents(db, [
      makeEvent({
        description: 'Drone music in the cathedral',
        locations: [{ locality: 'Malmö' }],
      }),
    ])
    // Description tokens are back in the haystack (gone from redis since
    // VEN-971)…
    expect(await searchUris('cathedral')).toEqual([uriOf('rk1')])
    // …prefix search works through the tsvector…
    expect(await searchUris('cathe:*')).toEqual([uriOf('rk1')])
    // …and "malmo finds Malmö" holds because the haystack is fold-normalized
    // app-side before the tsvector sees it.
    expect(await searchUris('malmo')).toEqual([uriOf('rk1')])
    expect(await searchUris('rlin:*')).toEqual([])
  })

  it('upserts on the key instead of duplicating, and a batch lands whole', async () => {
    await pgUpsertEvents(db, [
      makeEvent(),
      makeEvent({ rkey: 'rk2', uri: uriOf('rk2') }),
      makeEvent({ rkey: 'rk3', uri: uriOf('rk3') }),
    ])
    await pgUpsertEvents(db, [makeEvent({ name: 'Renamed' })])
    const { rows } = await db.query<{ count: string }>(
      `select count(*)::text as count from events`,
    )
    expect(rows[0].count).toBe('3')
    expect((await eventRow(uriOf('rk1')))?.name).toBe('Renamed')
  })

  it('keeps the cid column as a recovered-only sidecar, inline winning at read', async () => {
    // The column mirrors the redis cidKey: only pgSetEventCid writes it, the
    // latest recovery winning, and record upserts never touch it — the
    // record's own inline cid travels in the payload and beats the column at
    // read time.
    const effectiveCid = async () => {
      const { rows } = await db.query<{ cid: string | null }>(
        `select coalesce(payload->>'cid', cid) as cid from events where uri = $1`,
        [uriOf('rk1')],
      )
      return rows[0].cid
    }
    await pgUpsertEvents(db, [makeEvent({ cid: 'bafyinline' })])
    expect((await eventRow(uriOf('rk1')))?.cid).toBeNull()
    expect(await effectiveCid()).toBe('bafyinline')
    // The record re-publishes without an inline cid; a later recovery fills
    // the gap and the read serves the recovered value, not the stale inline.
    await pgUpsertEvents(db, [makeEvent()])
    expect(await effectiveCid()).toBeNull()
    await pgSetEventCid(db, uriOf('rk1'), 'bafyrecovered')
    expect(await effectiveCid()).toBe('bafyrecovered')
    // A newer recovery overwrites an older one (redis cidKey semantics)…
    await pgSetEventCid(db, uriOf('rk1'), 'bafynewer')
    expect(await effectiveCid()).toBe('bafynewer')
    // …a re-ingest leaves the recovery in place…
    await pgUpsertEvents(db, [makeEvent({ name: 'Updated' })])
    expect(await effectiveCid()).toBe('bafynewer')
    // …and an inline cid coming back wins at read without erasing it.
    await pgUpsertEvents(db, [makeEvent({ cid: 'bafyinline2' })])
    expect(await effectiveCid()).toBe('bafyinline2')
  })

  it('skips unkeyable uris and dedupes the batch on the conflict key', async () => {
    // Two malformed URIs sharing (did, rkey) must not collapse onto one pg
    // row — they are skipped outright — and a same-key duplicate within one
    // batch must not kill the statement ("ON CONFLICT cannot affect row a
    // second time"): last write wins instead.
    await pgUpsertEvents(db, [
      makeEvent({ uri: 'https://not-atproto/one' }),
      makeEvent({ uri: 'https://not-atproto/two' }),
      makeEvent({ name: 'First' }),
      makeEvent({ name: 'Last' }),
    ])
    const { rows } = await db.query<{ uri: string; name: string }>(
      `select uri, name from events`,
    )
    expect(rows).toEqual([{ uri: uriOf('rk1'), name: 'Last' }])
  })

  it('stores unparseable timestamps as null instead of failing the batch', async () => {
    await pgUpsertEvents(db, [
      makeEvent({ startsAt: 'not a date', createdAt: 'also not' }),
    ])
    const row = await eventRow(uriOf('rk1'))
    expect(row?.starts_at).toBeNull()
    expect(row?.created_at).toBeNull()
  })

  it('stores expanded-year timestamps as null instead of wedging the chunk', async () => {
    // JS Date.parse accepts ISO expanded years ('+010000-…'), but
    // toISOString renders them in the expanded form Postgres rejects — one
    // such record must read as undated, not fail its whole batch (and hold
    // the repo's rev back) deterministically on every retry.
    await pgUpsertEvents(db, [
      makeEvent({
        startsAt: '+010000-01-01T00:00:00.000Z',
        endsAt: '-000001-01-01T00:00:00.000Z',
      }),
    ])
    const row = await eventRow(uriOf('rk1'))
    expect(row?.starts_at).toBeNull()
    expect(row?.ends_at).toBeNull()
    expect(row?.name).toBe('Organ Recital')
  })

  it('stores the locations_text haystack folded by JS, not the database locale', async () => {
    await pgUpsertEvents(db, [
      makeEvent({
        locations: [
          { name: 'Sankt Johannes', locality: 'Malmö' },
          { locality: 'Malmö' },
        ],
      }),
    ])
    const row = await eventRow(uriOf('rk1'))
    // Deduped across locations, one entry per locationText field, and
    // 'Malmö' folded to 'malmö' by toLowerCase — the fold SQL lower()
    // cannot promise under a C-style locale.
    expect(row?.locations_text).toEqual(['sankt johannes', 'malmö'])
  })

  it('joins sidecar artists into search_text when the event lands second', async () => {
    await pgUpsertExtras(
      db,
      { did: DID, rkey: 'rk1' },
      { artists: [{ name: 'Kali Malone', order: 0 }] },
    )
    await pgUpsertEvents(db, [makeEvent()])
    // "kali" exists only in the sidecar; the joined haystack still matches —
    // the gap the redis prefix index could never close.
    expect(await searchUris('kali')).toEqual([uriOf('rk1')])
  })
})

describe('pgUpsertExtras / pgDeleteExtras', () => {
  it('reaches the haystack of an event upserted before the sidecar arrived', async () => {
    await pgUpsertEvents(db, [makeEvent()])
    expect(await searchUris('kali')).toEqual([])
    await pgUpsertExtras(
      db,
      { did: DID, rkey: 'rk1' },
      { artists: [{ name: 'Kali Malone', order: 0 }] },
    )
    expect(await searchUris('kali')).toEqual([uriOf('rk1')])
  })

  it('re-crediting replaces the sidecar half of the haystack and facet', async () => {
    await pgUpsertEvents(db, [makeEvent()])
    await pgUpsertExtras(
      db,
      { did: DID, rkey: 'rk1' },
      { artists: [{ name: 'Kali Malone', order: 0 }] },
    )
    await pgUpsertExtras(
      db,
      { did: DID, rkey: 'rk1' },
      { artists: [{ name: 'Ellen Arkbro', order: 0 }] },
    )
    expect(await searchUris('kali')).toEqual([])
    expect(await searchUris('arkbro')).toEqual([uriOf('rk1')])
    const { rows } = await db.query<{ artist_names: string[] }>(
      `select artist_names from event_extras where did = $1 and rkey = $2`,
      [DID, 'rk1'],
    )
    expect(rows[0].artist_names).toEqual(['ellen arkbro'])
  })

  it('an unchanged re-credit is idempotent (the steady-state re-walk case)', async () => {
    await pgUpsertEvents(db, [makeEvent()])
    const credit = { artists: [{ name: 'Kali Malone', order: 0 }] }
    await pgUpsertExtras(db, { did: DID, rkey: 'rk1' }, credit)
    await pgUpsertExtras(db, { did: DID, rkey: 'rk1' }, credit)
    expect(await searchUris('kali')).toEqual([uriOf('rk1')])
    const { rows } = await db.query(`select 1 from event_extras`)
    expect(rows).toHaveLength(1)
  })

  it('an identical re-credit still heals a drifted joined haystack', async () => {
    // The refresh is guarded on the *value* being wrong, never on whether
    // the sidecar changed — a change-gate would leave race-drifted rows
    // broken forever, since the natural repair is exactly a re-walk writing
    // the same sidecar again.
    await pgUpsertEvents(db, [makeEvent()])
    const credit = { artists: [{ name: 'Kali Malone', order: 0 }] }
    await pgUpsertExtras(db, { did: DID, rkey: 'rk1' }, credit)
    await db.query(
      `update events set search_text = record_text where uri = $1`,
      [uriOf('rk1')],
    )
    expect(await searchUris('kali')).toEqual([])
    await pgUpsertExtras(db, { did: DID, rkey: 'rk1' }, credit)
    expect(await searchUris('kali')).toEqual([uriOf('rk1')])
  })

  it('strips NULs and caps oversized haystacks instead of failing the batch', async () => {
    // Postgres rejects U+0000 in text and jsonb outright, and the generated
    // tsvector errors past 1MiB — and a deterministic statement error would
    // wedge the same window/chunk on every retry. Hostile strings must cost
    // precision on their own event, never the batch.
    const hugeDescription = Array.from(
      { length: 70_000 },
      (_unused, i) => `tok${i.toString(36)}`,
    ).join(' ')
    await pgUpsertEvents(db, [
      makeEvent({
        name: 'Nul\u0000Name',
        description: hugeDescription,
        tags: ['am\u0000bient'],
      }),
      makeEvent({
        rkey: 'rk2',
        uri: uriOf('rk2'),
        // The literal 7 characters \u0000 (backslash, u, four zeros): its
        // serialization CONTAINS the escape of an actual NUL, so a strip
        // applied to the serialized JSON would truncate it to a bare
        // backslash and break the payload parameter.
        description: 'literal \\u0000 escape',
      }),
    ])
    const row = await eventRow(uriOf('rk1'))
    expect(row?.name).toBe('NulName')
    expect(row?.tags).toEqual(['ambient'])
    expect((row?.payload as VenueEvent).name).toBe('NulName')
    // Early tokens survive the cap and search still answers.
    expect(await searchUris('tok0')).toEqual([uriOf('rk1')])
    // The batch-mate was untouched by its neighbor's hostility, and its
    // literal backslash-u0000 text round-tripped unmangled.
    const mate = await eventRow(uriOf('rk2'))
    expect((mate?.payload as VenueEvent).description).toBe(
      'literal \\u0000 escape',
    )
  })

  it('stores a venue name of nothing but NULs as no venue at all', async () => {
    // Postgres rejects U+0000 and the writers strip it, so a name made of
    // them strips to '' — the one value the column must never hold, since
    // every reader treats null as "this event names no venue".
    await pgUpsertEvents(db, [makeEvent()])
    await pgUpsertExtras(
      db,
      { did: DID, rkey: 'rk1' },
      {
        artists: [{ name: 'Kali Malone', order: 0 }],
        venueName: '\u0000\u0000',
      },
    )
    const { rows } = await db.query<{ venue_name: string | null }>(
      `select venue_name from event_extras where did = $1 and rkey = $2`,
      [DID, 'rk1'],
    )
    expect(rows).toEqual([{ venue_name: null }])
  })

  it('deleting the sidecar removes its tokens but keeps the record half', async () => {
    await pgUpsertEvents(db, [makeEvent({ description: 'cathedral drone' })])
    await pgUpsertExtras(
      db,
      { did: DID, rkey: 'rk1' },
      { artists: [{ name: 'Kali Malone', order: 0 }] },
    )
    await pgDeleteExtras(db, { did: DID, rkey: 'rk1' })
    expect(await searchUris('kali')).toEqual([])
    expect(await searchUris('cathedral')).toEqual([uriOf('rk1')])
    const { rows } = await db.query(`select 1 from event_extras`)
    expect(rows).toEqual([])
  })
})

describe('pgDeleteEvent', () => {
  it('removes the row and its searchability', async () => {
    await pgUpsertEvents(db, [makeEvent()])
    await pgDeleteEvent(db, uriOf('rk1'))
    expect(await eventRow(uriOf('rk1'))).toBeUndefined()
    expect(await searchUris('organ')).toEqual([])
  })

  it('keeps the shared sidecar while a twin in another collection remains', async () => {
    const twin = 'events.smokesignal.calendar.event'
    await pgUpsertEvents(db, [
      makeEvent(),
      makeEvent({ uri: uriOf('rk1', twin) }),
    ])
    await pgUpsertExtras(
      db,
      { did: DID, rkey: 'rk1' },
      { artists: [{ name: 'Kali Malone', order: 0 }] },
    )
    await pgDeleteEvent(db, uriOf('rk1'))
    const kept = await db.query(`select 1 from event_extras`)
    expect(kept.rows).toHaveLength(1)
    // The last twin takes the sidecar with it.
    await pgDeleteEvent(db, uriOf('rk1', twin))
    const gone = await db.query(`select 1 from event_extras`)
    expect(gone.rows).toEqual([])
  })

  it('is a no-op for an unknown uri', async () => {
    await expect(pgDeleteEvent(db, uriOf('missing'))).resolves.toBeUndefined()
  })

  it('reclaims a sidecar even when the event row never reached Postgres', async () => {
    // Stage-2 window: redis holds events pg lacks (rev-skipped repos are not
    // re-walked), while extras commits mirror unconditionally. A replayed
    // event delete must still take the orphan sidecar with it, or a future
    // same-rkey event would be credited with artists the redis store no
    // longer serves.
    await pgUpsertExtras(
      db,
      { did: DID, rkey: 'rk1' },
      { artists: [{ name: 'Kali Malone', order: 0 }] },
    )
    await pgDeleteEvent(db, uriOf('rk1'))
    const { rows } = await db.query(`select 1 from event_extras`)
    expect(rows).toEqual([])
  })
})

describe('pgTrimEvents', () => {
  // Fixed horizon, so each fixture's side of it is legible in its dates.
  const CUTOFF = Date.parse('2026-10-02T00:00:00.000Z')

  async function remainingUris(): Promise<string[]> {
    const { rows } = await db.query<{ uri: string }>(
      `select uri from events order by uri`,
    )
    return rows.map((r) => r.uri)
  }

  async function remainingExtras(): Promise<string[]> {
    const { rows } = await db.query<{ rkey: string }>(
      `select rkey from event_extras order by rkey`,
    )
    return rows.map((r) => r.rkey)
  }

  it('deletes exactly the rows behind the horizon, on the orderScore clock', async () => {
    await pgUpsertEvents(db, [
      makeEvent({ rkey: 'aged', startsAt: '2026-09-01T20:00:00.000Z' }),
      makeEvent({ rkey: 'live', startsAt: '2026-11-05T20:00:00.000Z' }),
      // greatest(ends_at, starts_at): a long event that started before the
      // cutoff but is still running stays — the clock the redis trim and
      // every pg reader's horizonClause share.
      makeEvent({
        rkey: 'running',
        startsAt: '2026-09-01T20:00:00.000Z',
        endsAt: '2026-11-10T00:00:00.000Z',
      }),
      // Undated events age by createdAt…
      makeEvent({
        rkey: 'undated-aged',
        startsAt: undefined,
        createdAt: '2026-01-01T00:00:00.000Z',
      }),
      makeEvent({
        rkey: 'undated-live',
        startsAt: undefined,
        createdAt: '2026-10-20T00:00:00.000Z',
      }),
      // …and a row with no parseable time at all scores the epoch (oldest),
      // matching orderScore's 0 — behind any real horizon.
      makeEvent({ rkey: 'timeless', startsAt: undefined, createdAt: 'junk' }),
    ])
    await pgTrimEvents(db, CUTOFF)
    expect(await remainingUris()).toEqual(
      [uriOf('live'), uriOf('running'), uriOf('undated-live')].sort(),
    )
  })

  it('reclaims dead rows’ sidecars, sparing shared and pre-arrival ones', async () => {
    const twin = 'events.smokesignal.calendar.event'
    await pgUpsertEvents(db, [
      makeEvent({ rkey: 'aged', startsAt: '2026-09-01T20:00:00.000Z' }),
      makeEvent({ rkey: 'shared', startsAt: '2026-09-01T20:00:00.000Z' }),
      // A live twin in another collection keeps the shared sidecar — the
      // same guard pgDeleteEvent runs.
      makeEvent({
        rkey: 'shared',
        uri: uriOf('shared', twin),
        startsAt: '2026-11-05T20:00:00.000Z',
      }),
    ])
    await pgUpsertExtras(
      db,
      { did: DID, rkey: 'aged' },
      { artists: [{ name: 'Kali Malone', order: 0 }] },
    )
    await pgUpsertExtras(
      db,
      { did: DID, rkey: 'shared' },
      { artists: [{ name: 'Ellen Arkbro', order: 0 }] },
    )
    // A sidecar that arrived ahead of its event (normal replay state) is not
    // the trim's to reclaim: the cursor has passed it, and the repo's
    // rev-skip means no later walk is guaranteed to re-credit it.
    await pgUpsertExtras(
      db,
      { did: DID, rkey: 'early' },
      { artists: [{ name: 'Caterina Barbieri', order: 0 }] },
    )
    await pgTrimEvents(db, CUTOFF)
    expect(await remainingExtras()).toEqual(['early', 'shared'])
  })

  it('ages out sidecars that never found an event, sparing fresh and held ones', async () => {
    // Extras records carry no dates, so only this sweep bounds them: a
    // sidecar with no event row ages out once updated_at falls behind the
    // horizon, while a fresh pre-arrival orphan and a sidecar whose event
    // still exists stay — however old — because every upsert refreshes
    // updated_at and the event-held case is not an orphan at all.
    await pgUpsertExtras(
      db,
      { did: DID, rkey: 'fresh-orphan' },
      { artists: [{ name: 'Kali Malone', order: 0 }] },
    )
    await pgUpsertExtras(
      db,
      { did: DID, rkey: 'stale-orphan' },
      { artists: [{ name: 'Ellen Arkbro', order: 0 }] },
    )
    await pgUpsertEvents(db, [
      makeEvent({ rkey: 'held', startsAt: '2026-11-05T20:00:00.000Z' }),
    ])
    await pgUpsertExtras(
      db,
      { did: DID, rkey: 'held' },
      { artists: [{ name: 'Caterina Barbieri', order: 0 }] },
    )
    await db.query(
      `update event_extras set updated_at = '2026-09-01T00:00:00.000Z'
       where rkey in ('stale-orphan', 'held')`,
    )
    await pgTrimEvents(db, CUTOFF)
    expect(await remainingExtras()).toEqual(['fresh-orphan', 'held'])
  })

  it('touches no repo state or presence — no rev invalidation', async () => {
    await pgSetRepoState(db, DID, { pds: 'https://pds.example', rev: '3lzrev' })
    await pgSetVenuePresence(db, DID, '{"name":"Atonal"}')
    await pgUpsertEvents(db, [
      makeEvent({ rkey: 'aged', startsAt: '2026-09-01T20:00:00.000Z' }),
    ])
    await pgTrimEvents(db, CUTOFF)
    expect(await remainingUris()).toEqual([])
    const repo = (await db.query(`select rev from repo_state`)).rows
    expect(repo).toEqual([{ rev: '3lzrev' }])
    const presence = (await db.query(`select 1 from venue_presence`)).rows
    expect(presence).toHaveLength(1)
  })

  it('is a no-op on an empty or already-trimmed store', async () => {
    await pgTrimEvents(db, CUTOFF)
    await pgUpsertEvents(db, [
      makeEvent({ rkey: 'live', startsAt: '2026-11-05T20:00:00.000Z' }),
    ])
    await pgTrimEvents(db, CUTOFF)
    await pgTrimEvents(db, CUTOFF)
    expect(await remainingUris()).toEqual([uriOf('live')])
  })
})

describe('repo state', () => {
  it('registers known repos without disturbing synced state', async () => {
    await pgMarkRepoSynced(db, 'did:plc:a', 1_761_000_000_000)
    await pgAddKnownRepos(db, ['did:plc:a', 'did:plc:b', 'did:plc:b'])
    const { rows } = await db.query<{ did: string; synced_at_ms: unknown }>(
      `select did, synced_at_ms from repo_state order by did`,
    )
    expect(rows.map((r) => r.did)).toEqual(['did:plc:a', 'did:plc:b'])
    expect(Number(rows[0].synced_at_ms)).toBe(1_761_000_000_000)
    expect(rows[1].synced_at_ms).toBeNull()
  })

  it('setRepoState replaces its columns and leaves synced_at_ms alone', async () => {
    await pgMarkRepoSynced(db, 'did:plc:a', 42)
    await pgSetRepoState(db, 'did:plc:a', {
      pds: 'https://pds.example',
      pdsAt: 41,
      rev: '3lzrev',
      gen: 2,
      presenceFailed: true,
    })
    let row = (
      await db.query(`select * from repo_state where did = 'did:plc:a'`)
    ).rows[0]
    expect(row.pds).toBe('https://pds.example')
    expect(Number(row.pds_at_ms)).toBe(41)
    expect(row.rev).toBe('3lzrev')
    expect(row.gen).toBe(2)
    expect(row.presence_failed).toBe(true)
    expect(Number(row.synced_at_ms)).toBe(42)
    // Writing a state without pds/rev clears the stale values — the redis
    // writer replaces the whole serialized state, and this must match.
    await pgSetRepoState(db, 'did:plc:a', {})
    row = (await db.query(`select * from repo_state where did = 'did:plc:a'`))
      .rows[0]
    expect(row.pds).toBeNull()
    expect(row.rev).toBeNull()
    expect(row.gen).toBeNull()
    expect(row.presence_failed).toBe(false)
    expect(Number(row.synced_at_ms)).toBe(42)
  })
})

describe('meta and venue presence', () => {
  it('round-trips meta fields, last write winning', async () => {
    await pgSetMeta(db, 'jetstreamCursor', '100')
    await pgSetMeta(db, 'jetstreamCursor', '200')
    const { rows } = await db.query<{ value: string }>(
      `select value from meta where field = 'jetstreamCursor'`,
    )
    expect(rows).toEqual([{ value: '200' }])
  })

  it('upserts and deletes the presence mirror', async () => {
    await pgSetVenuePresence(db, DID, '{"name":"Atonal"}')
    await pgSetVenuePresence(db, DID, '{"name":"Berghain"}')
    const { rows } = await db.query<{ record: string }>(
      `select record from venue_presence where did = $1`,
      [DID],
    )
    expect(rows).toEqual([{ record: '{"name":"Berghain"}' }])
    await pgDeleteVenuePresence(db, DID)
    const gone = await db.query(`select 1 from venue_presence`)
    expect(gone.rows).toEqual([])
  })
})
