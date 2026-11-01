import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeRedis } from '#/test/fake-redis'
import { TEST_EVENT_COLLECTION, makeTestEvent } from '#/test/event'
import { pgliteDb } from '#/test/pglite'
import { clearServingSeams, freshStore, seamRedis } from '#/test/store-seams'
import {
  EXTRAS_PREFIX,
  EVENT_PREFIX,
  KEY_PREFIX,
} from '#/lib/events/store-keys'
import { atUri, ingestCutoffMs } from '#/lib/events/parse'
import {
  orderTsSql,
  pgOrderMs,
  runMigrations,
  STORE_GENERATION,
} from './migrations'
import {
  pgSetRepoState,
  pgSetVenuePresence,
  pgUpsertEvents,
  pgUpsertExtras,
} from './writes'
import { verifyStoreParity } from './parity'
import type * as StoreModule from '#/lib/events/store'
import type { DbClient } from './migrations'
import type { VenueEvent } from '#/lib/events/types'

// The cutover-gate comparison (VEN-972 stage 5), seeded through the REAL
// writers on both sides: redis state is written by store.ts against the
// injected FakeRedis (so the gate is checked against the store's actual key
// contract, not a test replica of it), pg state by the stage-2 SQL writers
// against a real (WASM) Postgres. Only hostile/legacy fixtures — payloads
// and key shapes no current writer produces — are seeded raw.
//
// The horizon is pinned per-test (EVENT_MAX_AGE_DAYS=30) because
// ingestCutoffMs reads the ambient env by default: without the stub, a
// pulled production env with a longer horizon would flip the classification
// assertions below.

let store: typeof StoreModule
let redis: FakeRedis
let lite: PGlite
let db: DbClient

const NOW = Date.parse('2026-11-01T12:00:00.000Z')
const CUTOFF = ingestCutoffMs(NOW, '30')
const DID = 'did:plc:parity'

beforeEach(async () => {
  store = await freshStore('redis')
  // After freshStore (it resets env stubs). DATABASE_URL cleared so the
  // store's dual-write pg leg stays off — pg is seeded directly through the
  // SQL writers against the PGlite the gate reads.
  vi.stubEnv('EVENT_MAX_AGE_DAYS', '30')
  vi.stubEnv('DATABASE_URL', '')
  redis = await seamRedis()
  lite = new PGlite()
  db = pgliteDb(lite)
  await runMigrations(db)
})

afterEach(async () => {
  await lite.close()
  vi.unstubAllEnvs()
  clearServingSeams()
})

function makeEvent(
  rkey: string,
  overrides: Partial<VenueEvent> = {},
): VenueEvent {
  return makeTestEvent(DID, rkey, {
    startsAt: '2026-11-05T20:00:00.000Z',
    ...overrides,
  })
}

function verify(sampleCap?: number) {
  return verifyStoreParity({ redis, db, nowMs: NOW, sampleCap })
}

describe('verifyStoreParity', () => {
  it('reports two empty stores as safe', async () => {
    const report = await verify()
    expect(report.events).toMatchObject({
      redisKeys: 0,
      redisIndexed: 0,
      pgRows: 0,
      matched: 0,
      missing: { count: 0 },
      behindHorizon: { count: 0 },
      clockDivergence: { count: 0 },
      unparseable: { count: 0 },
      pgOnly: { count: 0 },
    })
    expect(report.safeToCutOver).toBe(true)
    expect(report.cutoffMs).toBe(CUTOFF)
    expect(report.generation).toBe(STORE_GENERATION)
  })

  it('matches events present in both stores', async () => {
    const e = makeEvent('rk-both')
    await store.upsertEvents([e])
    await pgUpsertEvents(db, [e])
    const report = await verify()
    expect(report.events.matched).toBe(1)
    expect(report.events.redisKeys).toBe(1)
    expect(report.events.redisIndexed).toBe(1)
    expect(report.events.pgRows).toBe(1)
    expect(report.safeToCutOver).toBe(true)
  })

  it('flags a fresh redis-only event as missing and blocks cutover', async () => {
    const e = makeEvent('rk-gap')
    await store.upsertEvents([e])
    const report = await verify()
    expect(report.events.missing).toEqual({ count: 1, sample: [e.uri] })
    expect(report.safeToCutOver).toBe(false)
  })

  it('classifies a redis-only event behind the ingest horizon as expected', async () => {
    const e = makeEvent('rk-old', {
      createdAt: '2026-08-01T00:00:00.000Z',
      startsAt: '2026-08-01T20:00:00.000Z',
      endsAt: '2026-08-02T01:00:00.000Z',
    })
    await store.upsertEvents([e])
    const report = await verify()
    expect(report.events.behindHorizon.count).toBe(1)
    expect(report.events.missing.count).toBe(0)
    expect(report.safeToCutOver).toBe(true)
  })

  it('treats a dateless payload as behind the horizon, not missing', async () => {
    // eventTimeMs is null for it, so today's ingest gate would reject it —
    // its absence from pg is correct, whatever wrote it to redis long ago.
    const e = makeEvent('rk-undated', { createdAt: 'not a date' })
    delete e.startsAt
    await store.upsertEvents([e])
    const report = await verify()
    expect(report.events.behindHorizon.count).toBe(1)
    expect(report.safeToCutOver).toBe(true)
  })

  it('classifies the stage-4 clock trade (pg-unrenderable dates) as expected', async () => {
    // JS parses the expanded-year start (far future, inside the JS horizon)
    // but Postgres cannot render it, so the pg row is clocked by its stale
    // createdAt and the retention DELETE reaps it: redis-only by design.
    const e = makeEvent('rk-expanded', {
      createdAt: '2026-09-15T00:00:00.000Z',
      startsAt: '+010000-01-01T00:00:00.000Z',
    })
    await store.upsertEvents([e])
    const report = await verify()
    expect(report.events.clockDivergence.count).toBe(1)
    expect(report.events.missing.count).toBe(0)
    expect(report.safeToCutOver).toBe(true)
  })

  it('counts an unparseable redis payload without blocking cutover', async () => {
    // Raw seed on purpose: no writer produces a corrupt payload.
    await redis.set(`${EVENT_PREFIX}at://${DID}/x/rk-junk`, '{not json')
    const report = await verify()
    expect(report.events.unparseable.count).toBe(1)
    expect(report.safeToCutOver).toBe(true)
  })

  it('counts pg-only events as informational', async () => {
    const e = makeEvent('rk-pg-only')
    await pgUpsertEvents(db, [e])
    const report = await verify()
    expect(report.events.pgOnly).toEqual({ count: 1, sample: [e.uri] })
    expect(report.safeToCutOver).toBe(true)
  })

  it('separates extras gaps from designed orphan reaping', async () => {
    const seeded = makeEvent('rk-ex')
    await store.upsertEvents([seeded])
    await pgUpsertEvents(db, [seeded])
    // Sidecar present in both stores.
    await store.upsertExtras({ did: DID, rkey: 'rk-ex' }, [
      { name: 'Kali Malone', order: 0 },
    ])
    await pgUpsertExtras(db, { did: DID, rkey: 'rk-ex' }, [
      { name: 'Kali Malone', order: 0 },
    ])
    // Redis-only sidecar whose event pg holds: a real mirror gap.
    await store.upsertExtras({ did: DID, rkey: 'rk-gap' }, [
      { name: 'Ellen Arkbro', order: 0 },
    ])
    await pgUpsertEvents(db, [makeEvent('rk-gap')])
    // Redis-only sidecar with no event anywhere in pg: the orphan the
    // stage-4 age-bound sweep deletes by design.
    await store.upsertExtras({ did: DID, rkey: 'rk-orphan' }, [
      { name: 'Caterina Barbieri', order: 0 },
    ])
    const report = await verify()
    expect(report.extras.matched).toBe(1)
    expect(report.extras.missing).toEqual({
      count: 1,
      sample: [`${DID}/rk-gap`],
    })
    expect(report.extras.orphanNoPgEvent.count).toBe(1)
    expect(report.safeToCutOver).toBe(false)
  })

  it('classifies legacy uri-shaped extras keys by their derived pair', async () => {
    // Pre-VEN-847 keys the lazy migrateExtrasKeys pass can miss. No current
    // writer produces them, so they are seeded raw.
    const legacyMirrored = atUri(DID, TEST_EVENT_COLLECTION, 'rk-leg-ok')
    const legacyGap = atUri(DID, TEST_EVENT_COLLECTION, 'rk-leg-gap')
    await redis.set(`${EXTRAS_PREFIX}${legacyMirrored}`, '[]')
    await redis.set(`${EXTRAS_PREFIX}${legacyGap}`, '[]')
    // The mirrored pair exists in pg (event + extras row): not a gap.
    await pgUpsertEvents(db, [makeEvent('rk-leg-ok')])
    await pgUpsertExtras(db, { did: DID, rkey: 'rk-leg-ok' }, [
      { name: 'Kali Malone', order: 0 },
    ])
    // The gap pair has its event in pg but no extras row: a real sidecar
    // gap hiding behind a legacy key — it must still block.
    await pgUpsertEvents(db, [makeEvent('rk-leg-gap')])
    const report = await verify()
    expect(report.extras.legacyUriKeys).toBe(2)
    expect(report.extras.matched).toBe(1)
    expect(report.extras.missing).toEqual({
      count: 1,
      sample: [`${DID}/rk-leg-gap`],
    })
    expect(report.safeToCutOver).toBe(false)
  })

  it('dedupes a legacy key against its migrated twin', async () => {
    await store.upsertExtras({ did: DID, rkey: 'rk-twin-x' }, [
      { name: 'Kali Malone', order: 0 },
    ])
    await redis.set(
      `${EXTRAS_PREFIX}${atUri(DID, TEST_EVENT_COLLECTION, 'rk-twin-x')}`,
      '[]',
    )
    await pgUpsertEvents(db, [makeEvent('rk-twin-x')])
    await pgUpsertExtras(db, { did: DID, rkey: 'rk-twin-x' }, [
      { name: 'Kali Malone', order: 0 },
    ])
    const report = await verify()
    expect(report.extras.redisKeys).toBe(2)
    expect(report.extras.legacyUriKeys).toBe(1)
    expect(report.extras.matched).toBe(1)
    expect(report.extras.missing.count).toBe(0)
    expect(report.safeToCutOver).toBe(true)
  })

  it('flags venue presence missing from pg', async () => {
    await store.setVenuePresence('did:plc:venue-a', '{"v":1}')
    await store.setVenuePresence('did:plc:venue-b', '{"v":1}')
    await pgSetVenuePresence(db, 'did:plc:venue-a', '{"v":1}')
    await pgSetVenuePresence(db, 'did:plc:venue-c', '{"v":1}')
    const report = await verify()
    expect(report.presence.redisFields).toBe(2)
    expect(report.presence.pgRows).toBe(2)
    expect(report.presence.redisOnly).toEqual({
      count: 1,
      sample: ['did:plc:venue-b'],
    })
    expect(report.presence.pgOnly.count).toBe(1)
    expect(report.safeToCutOver).toBe(false)
  })

  it('reports repo coverage against the current store generation', async () => {
    await store.addKnownRepos(['did:plc:r1', 'did:plc:r2'])
    await pgSetRepoState(db, 'did:plc:r1', { rev: 'a', gen: STORE_GENERATION })
    await pgSetRepoState(db, 'did:plc:r2', { rev: 'b' })
    const report = await verify()
    expect(report.repos).toEqual({
      redisKnown: 2,
      pgRows: 2,
      pgStamped: 1,
    })
  })

  it('caps sample lists but keeps full counts', async () => {
    const events: VenueEvent[] = []
    for (let i = 0; i < 5; i++) events.push(makeEvent(`rk-cap-${i}`))
    await store.upsertEvents(events)
    const report = await verify(2)
    expect(report.events.missing.count).toBe(5)
    expect(report.events.missing.sample).toHaveLength(2)
  })

  it('classifies collection twins by uri, not by (did, rkey)', async () => {
    // Same did/rkey under two collections are two distinct events; holding
    // one in pg must not mark the other matched.
    const a = makeEvent('rk-twin')
    const b: VenueEvent = {
      ...makeEvent('rk-twin'),
      uri: atUri(DID, 'events.smokesignal.calendar.event', 'rk-twin'),
    }
    await store.upsertEvents([a, b])
    await pgUpsertEvents(db, [a])
    const report = await verify()
    expect(report.events.matched).toBe(1)
    expect(report.events.missing).toEqual({ count: 1, sample: [b.uri] })
  })

  it('tallies unaudited families as residual without touching the verdict', async () => {
    // The families that stay in redis after cutover must be visible to the
    // operator but never classified as gaps.
    await redis.set(`${KEY_PREFIX}:rsvp:did:plc:a:rk1`, 'at://x/y/z')
    await redis.set(`${KEY_PREFIX}:post:did:plc:a:rk2`, 'member')
    await redis.set(`${KEY_PREFIX}:post:did:plc:b:rk3`, 'member')
    const report = await verify()
    expect(report.residual).toEqual({ rsvp: 1, post: 2 })
    expect(report.events.missing.count).toBe(0)
    expect(report.safeToCutOver).toBe(true)
  })

  it('pgOrderMs matches the SQL retention clock row for row', async () => {
    // The gate classifies ABSENT rows, so the JS twin cannot be replaced by
    // reading the SQL clock — this pins the two implementations together on
    // the edge shapes instead: ends<starts, missing dates, pg-unrenderable
    // expanded years, and nothing-renderable-at-all (the epoch fallback).
    const undated = makeEvent('rk-c4')
    delete undated.startsAt
    const junkDates = makeEvent('rk-c6', { createdAt: 'not a date' })
    delete junkDates.startsAt
    const cases: VenueEvent[] = [
      makeEvent('rk-c1'),
      makeEvent('rk-c2', { endsAt: '2026-11-06T22:00:00.000Z' }),
      makeEvent('rk-c3', { endsAt: '2026-11-01T00:00:00.000Z' }),
      undated,
      makeEvent('rk-c5', { startsAt: '+010000-01-01T00:00:00.000Z' }),
      junkDates,
    ]
    await pgUpsertEvents(db, cases)
    for (const e of cases) {
      const { rows } = await db.query<{ ms: number }>(
        `select (extract(epoch from ${orderTsSql('e')}) * 1000)::float8 as ms
           from events e where uri = $1`,
        [e.uri],
      )
      expect(rows[0]?.ms).toBe(pgOrderMs(e))
    }
  })
})

// Guards the uri shape the twin and legacy tests rely on.
it('derives test uris with the production collection', () => {
  expect(makeEvent('rk-x').uri).toBe(
    `at://${DID}/${TEST_EVENT_COLLECTION}/rk-x`,
  )
})
