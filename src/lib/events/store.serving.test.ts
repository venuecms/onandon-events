import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTestEvent } from '#/test/event'
import {
  clearDbSeam,
  injectFailingDb,
  installDbSeam,
  pgliteDb,
  withoutDbSeam,
} from '#/test/pglite'
import { clearServingSeams, freshStore } from '#/test/store-seams'
import { runMigrations } from '#/lib/db/migrations'
import { pgUpsertEvents } from '#/lib/db/writes'
import type * as StoreModule from './store'
import type { DbClient } from '#/lib/db/migrations'
import type { VenueEvent } from './types'

// The read seam (VEN-972 stage 3): Postgres serves every event read whenever
// a database is configured, with no redis fallback — a pg failure propagates
// instead of silently answering from the other store. The redis/memory leg
// answers only when no database exists. The SQL itself is covered by
// db/reads.test.ts; here we prove store.ts routes to it by seeding the two
// stores with *different* contents and watching which one answers.

let lite: PGlite
let db: DbClient
let store: typeof StoreModule

const NOW = Date.parse('2026-11-01T00:00:00.000Z')

function makeEvent(rkey: string, name: string): VenueEvent {
  return makeTestEvent('did:plc:serving', rkey, {
    name,
    startsAt: '2026-11-05T20:00:00.000Z',
  })
}

const PG_EVENT = makeEvent('in-pg', 'Only In Postgres')
const REDIS_EVENT = makeEvent('in-redis', 'Only In Redis')

// Seed the two stores apart: PG_EVENT straight into Postgres (not through the
// store, which would dual-write it), REDIS_EVENT through the store with the
// pg mirror silenced so it lands in redis alone.
async function seedDiverged(): Promise<void> {
  await pgUpsertEvents(db, [PG_EVENT])
  await withoutDbSeam(db, () => store.upsertEvents([REDIS_EVENT]))
}

beforeEach(async () => {
  lite = new PGlite()
  db = pgliteDb(lite)
  await runMigrations(db)
  installDbSeam(db)
  store = await freshStore('redis')
  await seedDiverged()
})

afterEach(async () => {
  clearDbSeam()
  clearServingSeams()
  vi.unstubAllEnvs()
  await lite.close()
})

describe('with a database configured', () => {
  it('loadAllEvents and countEvents answer from postgres', async () => {
    expect((await store.loadAllEvents()).map((e) => e.uri)).toEqual([
      PG_EVENT.uri,
    ])
    expect(await store.countEvents()).toBe(1)
  })

  it('loadFeedPage serves the exact pg page', async () => {
    const page = await store.loadFeedPage({}, {}, NOW)
    expect(page?.events.map((e) => e.uri)).toEqual([PG_EVENT.uri])
    expect(page?.matchedExact).toBe(true)
    expect(page?.total).toBe(1)
  })

  it('searchEvents and point lookups answer from postgres', async () => {
    expect(
      (await store.searchEvents({ q: 'postgres' })).map((e) => e.uri),
    ).toEqual([PG_EVENT.uri])
    expect(await store.loadEventByUris([REDIS_EVENT.uri])).toBeNull()
    expect(
      (await store.loadEventsByUris([PG_EVENT.uri])).map((e) => e.uri),
    ).toEqual([PG_EVENT.uri])
  })

  it('per-repo reads and the venue page answer from postgres', async () => {
    const page = await store.loadVenueEventsPage('did:plc:serving', {}, NOW)
    expect(page?.events.map((e) => e.uri)).toEqual([PG_EVENT.uri])
    expect(page?.matched).toBe(1)
    const byDid = await store.loadEventUrisByDids(['did:plc:serving'])
    expect(byDid.get('did:plc:serving')).toEqual([PG_EVENT.uri])
  })

  it('a pg read failure propagates — no silent redis answer', async () => {
    injectFailingDb('boom')
    await expect(store.loadAllEvents()).rejects.toThrow('boom')
  })

  it('redisCountEvents still asks the redis store alone', async () => {
    // The redis-specific probe keeps answering from the redis keyspace so
    // suites (and the cutover's parity tooling) can see it directly.
    expect(await store.redisCountEvents()).toBe(1)
  })
})

describe('pipeline state reads route to postgres too', () => {
  // The write-path cutover: the replay cursor, rev stamps, and known-repo
  // set all land in Postgres alone, so the readers the pipeline schedules
  // by must answer from Postgres — a cursor read from redis would be frozen
  // at whatever the keyspace held when writes stopped. Seed the stores
  // apart with the same dance as the events above: redis-only via the
  // db-less store, pg-only via a plain (now pg-serving) store write.
  it('getMeta ignores a diverged redis value', async () => {
    await withoutDbSeam(db, () => store.setMeta('lastReplayEnd', '111'))
    expect(await store.getMeta('lastReplayEnd')).toBe(null)
    await store.setMeta('lastReplayEnd', '222')
    expect(await store.getMeta('lastReplayEnd')).toBe('222')
  })

  it('repo state, sync times, and known repos answer from postgres', async () => {
    await withoutDbSeam(db, async () => {
      await store.setRepoState('did:plc:stale', { rev: 'redis-only' })
      await store.markRepoSynced('did:plc:stale', 1)
      await store.addKnownRepos(['did:plc:stale'])
    })
    expect(await store.getRepoState('did:plc:stale')).toEqual({})
    expect(await store.getRepoSyncTimes()).toEqual({})
    expect(await store.getKnownRepos()).toEqual([])
    await store.setRepoState('did:plc:fresh', { rev: 'pg', gen: 2 })
    expect(await store.getRepoState('did:plc:fresh')).toEqual({
      rev: 'pg',
      gen: 2,
    })
    expect(Object.keys(await store.getRepoStates(['did:plc:fresh']))).toEqual([
      'did:plc:fresh',
    ])
  })
})

describe('without a database', () => {
  beforeEach(() => {
    clearDbSeam()
  })

  it('reads answer from the redis leg', async () => {
    expect((await store.loadAllEvents()).map((e) => e.uri)).toEqual([
      REDIS_EVENT.uri,
    ])
    expect(await store.countEvents()).toBe(1)
  })

  it('state reads answer from the redis leg', async () => {
    await store.setMeta('lastReplayEnd', '333')
    expect(await store.getMeta('lastReplayEnd')).toBe('333')
    await store.setRepoState('did:plc:local', { rev: 'r' })
    expect(await store.getRepoState('did:plc:local')).toEqual({ rev: 'r' })
  })
})
