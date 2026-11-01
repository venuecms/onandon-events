import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTestEvent } from '#/test/event'
import {
  clearDbSeam,
  injectFailingDb,
  installDbSeam,
  pgliteDb,
} from '#/test/pglite'
import { clearServingSeams, freshStore } from '#/test/store-seams'
import type * as StoreModule from './store'
import type { DbClient } from '#/lib/db/migrations'
import type { VenueEvent } from './types'

// The dual-write seam (VEN-972 stage 2): with a database injected, every
// store write also lands in Postgres — while the serving store keeps
// answering reads exactly as before. The SQL itself is covered by
// writes.test.ts; here we prove the store functions actually call it, on
// BOTH serving legs: the memory path and the redis path, which is the one
// production runs (REDIS_URL is always set there), so a mirror call dropped
// from the redis branch must fail a test, not just the memory twin.

let lite: PGlite
let db: DbClient
let store: typeof StoreModule

const URI = 'at://did:plc:test/community.lexicon.calendar.event/rk1'
const TARGET = { did: 'did:plc:test', rkey: 'rk1' }

function makeEvent(overrides: Partial<VenueEvent> = {}): VenueEvent {
  return makeTestEvent('did:plc:test', 'rk1', {
    name: 'Event',
    createdAt: '2026-08-01T00:00:00.000Z',
    ...overrides,
  })
}

async function pgCount(table: string): Promise<number> {
  const { rows } = await db.query<{ count: string }>(
    `select count(*)::text as count from ${table}`,
  )
  return Number(rows[0].count)
}

beforeEach(() => {
  lite = new PGlite()
  db = pgliteDb(lite)
  installDbSeam(db)
})

afterEach(async () => {
  clearDbSeam()
  clearServingSeams()
  vi.unstubAllEnvs()
  await lite.close()
})

describe.each(['memory', 'redis'] as const)(
  'dual-write wiring (%s leg)',
  (leg) => {
    beforeEach(async () => {
      store = await freshStore(leg)
    })

    it('upsertEvents writes Postgres and the serving store together', async () => {
      await store.upsertEvents([makeEvent({ tags: ['Ambient'] })])
      // Both stores saw the write: the redis/memory leg took it…
      expect(await store.redisCountEvents()).toBe(1)
      // …and the Postgres row carries the extracted columns.
      const { rows } = await db.query<{ uri: string; tags: string[] }>(
        `select uri, tags from events`,
      )
      expect(rows).toEqual([{ uri: URI, tags: ['ambient'] }])
    })

    it('extras and deletes mirror too, including the shared-sidecar guard', async () => {
      await store.upsertEvent(makeEvent())
      await store.upsertExtras(TARGET, [{ name: 'Kali Malone', order: 0 }])
      expect(await pgCount('event_extras')).toBe(1)
      await store.deleteEvent(URI)
      expect(await pgCount('events')).toBe(0)
      expect(await pgCount('event_extras')).toBe(0)
    })

    it('an emptied sidecar mirrors as a delete', async () => {
      await store.upsertExtras(TARGET, [{ name: 'Kali Malone', order: 0 }])
      expect(await pgCount('event_extras')).toBe(1)
      await store.upsertExtras(TARGET, [])
      expect(await pgCount('event_extras')).toBe(0)
    })

    it('setEventCid fills the Postgres cid sidecar column', async () => {
      await store.upsertEvent(makeEvent())
      await store.setEventCid(URI, 'bafyrecovered')
      const { rows } = await db.query<{ cid: string | null }>(
        `select cid from events where uri = $1`,
        [URI],
      )
      expect(rows[0].cid).toBe('bafyrecovered')
    })

    it('meta, repo state, and presence writes all mirror', async () => {
      await store.setMeta('jetstreamCursor', '123')
      await store.markRepoSynced('did:plc:test', 42)
      await store.setRepoState('did:plc:test', { pds: 'https://pds.example' })
      await store.setVenuePresence('did:plc:test', '{"name":"Atonal"}')
      const meta = await db.query<{ value: string }>(
        `select value from meta where field = 'jetstreamCursor'`,
      )
      expect(meta.rows).toEqual([{ value: '123' }])
      const repo = (
        await db.query(`select * from repo_state where did = 'did:plc:test'`)
      ).rows[0]
      expect(repo.pds).toBe('https://pds.example')
      expect(Number(repo.synced_at_ms)).toBe(42)
      expect(await pgCount('venue_presence')).toBe(1)
      await store.deleteVenuePresence('did:plc:test')
      expect(await pgCount('venue_presence')).toBe(0)
    })

    it('setServingMeta skips the mirror — the cron write probe must not fail on a Postgres outage', async () => {
      // A mirrored write first, so the injected database is migrated and a
      // missing-table error can't masquerade as "the probe skipped the mirror".
      await store.setMeta('other', '1')
      await store.setServingMeta('lastRefreshedAt', '123')
      const { rows } = await db.query(
        `select 1 from meta where field = 'lastRefreshedAt'`,
      )
      expect(rows).toEqual([])
      // The serving store still took the stamp.
      expect(await store.getMeta('lastRefreshedAt')).toBe('123')
    })

    it('trimStore mirrors as the one horizon DELETE (VEN-972 stage 4)', async () => {
      const now = Date.parse('2026-11-01T00:00:00.000Z')
      await store.upsertEvents([
        makeEvent({ startsAt: '2026-11-05T00:00:00.000Z' }),
        makeTestEvent('did:plc:test', 'rk-aged', {
          name: 'Aged',
          createdAt: '2025-12-01T00:00:00.000Z',
          startsAt: '2026-01-01T00:00:00.000Z',
        }),
      ])
      expect(await pgCount('events')).toBe(2)
      await store.trimStore(now)
      // Both stores aged the same event out, on the same clock.
      const { rows } = await db.query<{ uri: string }>(`select uri from events`)
      expect(rows).toEqual([{ uri: URI }])
      expect((await store.loadAllEvents()).map((e) => e.uri)).toEqual([URI])
    })

    it('a trim-leg Postgres failure propagates after the serving trim ran', async () => {
      // Warm + seed through the healthy database first, then fail it: the
      // rejection must come from the mirrored DELETE, and the serving leg
      // must still have trimmed (the legs are not gated on each other).
      await store.upsertEvent(
        makeEvent({
          createdAt: '2025-12-01T00:00:00.000Z',
          startsAt: '2026-01-01T00:00:00.000Z',
        }),
      )
      injectFailingDb()
      const now = Date.parse('2026-11-01T00:00:00.000Z')
      await expect(store.trimStore(now)).rejects.toThrow('pg down')
      expect(await store.redisCountEvents()).toBe(0)
    })

    it('a Postgres failure propagates instead of being swallowed', async () => {
      // Warm the injected database first so the migration stamp is already
      // held: the rejection below must come from the mirrored *write*, not
      // from getDb()'s migration path — otherwise this test would keep
      // passing even if pgMirror started swallowing write errors.
      await store.setMeta('warm', '1')
      injectFailingDb()
      // The serving-store write still lands (the legs are not gated on each
      // other)…
      await expect(store.upsertEvent(makeEvent())).rejects.toThrow('pg down')
      expect(await store.redisCountEvents()).toBe(1)
    })
  },
)
