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
import { clearServingSeams, freshStore, seamRedis } from '#/test/store-seams'
import { KEY_PREFIX, extrasKey } from './store-keys'
import type * as StoreModule from './store'
import { DB_MIGRATED_SEAM_KEY } from '#/lib/db/client'
import type { DbClient } from '#/lib/db/migrations'
import type { VenueEvent } from './types'

// The write-path cutover (VEN-972 stage 5, pulled forward): with a database
// configured, Postgres is the serving store for every event-keyspace write.
// Upserts and state writes no longer touch redis at all — refilling a
// keyspace whose only remaining job is to be audited and dropped would walk
// the instance straight back to the maxmemory outage this change exists to
// end. Deletes and the trim keep a best-effort redis leg (deletes are the
// one command class an OOM redis still accepts), so the frozen keyspace
// keeps converging toward the parity gate's SAFE verdict instead of
// accumulating rows Postgres has correctly dropped. Without a database the
// redis/memory leg serves exactly as before — that path is covered by the
// legacy suites, which run with no db seam.

let lite: PGlite
let db: DbClient
let store: typeof StoreModule

const META_KEY = `${KEY_PREFIX}:meta`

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

// Land a write in the serving (redis/memory) leg alone — how the
// best-effort-delete tests arrange something for the redis leg to clean up,
// now that upserts no longer put it there.
function seedServingOnly(write: () => Promise<void>): Promise<void> {
  return withoutDbSeam(db, write)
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
  'pg-serving write path (%s fallback leg)',
  (leg) => {
    beforeEach(async () => {
      store = await freshStore(leg)
    })

    it('upsertEvents writes Postgres alone — the event keyspace stops refilling', async () => {
      await store.upsertEvents([makeEvent({ tags: ['Ambient'] })])
      const { rows } = await db.query<{ uri: string; tags: string[] }>(
        `select uri, tags from events`,
      )
      expect(rows).toEqual([{ uri: URI, tags: ['ambient'] }])
      // The redis/memory leg saw nothing: no payload, no feed-index member.
      expect(await store.redisCountEvents()).toBe(0)
    })

    it('extras upserts and the cid sidecar are pg-only too', async () => {
      await store.upsertEvent(makeEvent())
      await store.upsertExtras(TARGET, [{ name: 'Kali Malone', order: 0 }])
      expect(await pgCount('event_extras')).toBe(1)
      await store.setEventCid(URI, 'bafyrecovered')
      const { rows } = await db.query<{ cid: string | null }>(
        `select cid from events where uri = $1`,
        [URI],
      )
      expect(rows[0].cid).toBe('bafyrecovered')
      if (leg === 'redis') {
        const redis = await seamRedis()
        expect(await redis.exists(extrasKey(TARGET.did, TARGET.rkey))).toBe(0)
      }
    })

    it('an emptied sidecar still lands in Postgres as a delete', async () => {
      await store.upsertExtras(TARGET, [{ name: 'Kali Malone', order: 0 }])
      expect(await pgCount('event_extras')).toBe(1)
      await store.upsertExtras(TARGET, [])
      expect(await pgCount('event_extras')).toBe(0)
    })

    it('deleteEvent cleans both stores — the redis leg keeps the parity gate convergent', async () => {
      await seedServingOnly(() => store.upsertEvent(makeEvent()))
      await store.upsertEvent(makeEvent())
      expect(await store.redisCountEvents()).toBe(1)
      expect(await pgCount('events')).toBe(1)
      await store.deleteEvent(URI)
      expect(await pgCount('events')).toBe(0)
      expect(await store.redisCountEvents()).toBe(0)
    })

    it('meta, repo state, known repos, and presence round-trip through Postgres', async () => {
      await store.setMeta('jetstreamCursor', '123')
      expect(await store.getMeta('jetstreamCursor')).toBe('123')
      await store.addKnownRepos(['did:plc:test'])
      expect(await store.getKnownRepos()).toEqual(['did:plc:test'])
      await store.markRepoSynced('did:plc:test', 42)
      expect(await store.getRepoSyncTimes()).toEqual({ 'did:plc:test': 42 })
      await store.setRepoState('did:plc:test', {
        pds: 'https://pds.example',
        pdsAt: 7,
        rev: 'aaa',
        gen: 2,
        presenceFailed: true,
      })
      expect(await store.getRepoState('did:plc:test')).toEqual({
        pds: 'https://pds.example',
        pdsAt: 7,
        rev: 'aaa',
        gen: 2,
        presenceFailed: true,
      })
      expect(await store.getRepoStates(['did:plc:test', 'did:plc:none'])).toEqual(
        {
          'did:plc:test': {
            pds: 'https://pds.example',
            pdsAt: 7,
            rev: 'aaa',
            gen: 2,
            presenceFailed: true,
          },
        },
      )
      await store.setVenuePresence('did:plc:test', '{"name":"Atonal"}')
      expect(await pgCount('venue_presence')).toBe(1)
      await store.deleteVenuePresence('did:plc:test')
      expect(await pgCount('venue_presence')).toBe(0)
      if (leg === 'redis') {
        const redis = await seamRedis()
        expect(await redis.hGet(META_KEY, 'jetstreamCursor')).toBe(null)
        expect(await redis.sCard(`${KEY_PREFIX}:repos`)).toBe(0)
      }
    })

    it('presence deletes clear a redis-only field — the parity redisOnly check', async () => {
      await seedServingOnly(() =>
        store.setVenuePresence('did:plc:test', '{"name":"Atonal"}'),
      )
      await store.deleteVenuePresence('did:plc:test')
      if (leg === 'redis') {
        const redis = await seamRedis()
        expect(
          await redis.hGet(`${KEY_PREFIX}:venue-presence`, 'did:plc:test'),
        ).toBe(null)
      }
    })

    it('setServingMeta and getServingMeta stay on the serving store', async () => {
      await store.setMeta('warm', '1')
      await store.setServingMeta('lastRefreshedAt', '123')
      const { rows } = await db.query(
        `select 1 from meta where field = 'lastRefreshedAt'`,
      )
      expect(rows).toEqual([])
      expect(await store.getServingMeta('lastRefreshedAt')).toBe('123')
      // The mirrored reader answers from Postgres, where this field never
      // lands — machinery markers and data meta must not read each other.
      expect(await store.getMeta('lastRefreshedAt')).toBe(null)
    })

    it('trimStore: the pg horizon DELETE serves, the redis trim still frees memory', async () => {
      const now = Date.parse('2026-11-01T00:00:00.000Z')
      const aged = makeTestEvent('did:plc:test', 'rk-aged', {
        name: 'Aged',
        createdAt: '2025-12-01T00:00:00.000Z',
        startsAt: '2026-01-01T00:00:00.000Z',
      })
      await seedServingOnly(() => store.upsertEvent(aged))
      await store.upsertEvents([
        makeEvent({ startsAt: '2026-11-05T00:00:00.000Z' }),
        aged,
      ])
      expect(await pgCount('events')).toBe(2)
      await store.trimStore(now)
      const { rows } = await db.query<{ uri: string }>(`select uri from events`)
      expect(rows).toEqual([{ uri: URI }])
      // The redis leg aged its copy out too.
      expect(await store.redisCountEvents()).toBe(0)
    })

    it('a trim-leg Postgres failure propagates after the redis trim ran', async () => {
      const aged = makeTestEvent('did:plc:test', 'rk-aged', {
        name: 'Aged',
        createdAt: '2025-12-01T00:00:00.000Z',
        startsAt: '2026-01-01T00:00:00.000Z',
      })
      await seedServingOnly(() => store.upsertEvent(aged))
      await store.setMeta('warm', '1')
      injectFailingDb()
      const now = Date.parse('2026-11-01T00:00:00.000Z')
      await expect(store.trimStore(now)).rejects.toThrow('pg down')
      expect(await store.redisCountEvents()).toBe(0)
    })

    it('a Postgres failure propagates instead of being swallowed', async () => {
      await store.setMeta('warm', '1')
      injectFailingDb()
      await expect(store.upsertEvent(makeEvent())).rejects.toThrow('pg down')
      // And the skipped redis leg did not quietly take the write anyway.
      expect(await store.redisCountEvents()).toBe(0)
    })

    it('redis-machinery passes stand down while Postgres serves', async () => {
      expect(await store.migrateExtrasKeys()).toBe(0)
      expect(await store.rebuildFeedIndex()).toBe(0)
      if (leg === 'redis') {
        const redis = await seamRedis()
        // Not even their completion markers were written.
        expect(await redis.hKeys(META_KEY)).toEqual([])
      }
    })
  },
)

describe('best-effort redis legs under a broken redis (the maxmemory shape)', () => {
  beforeEach(async () => {
    store = await freshStore('redis')
  })

  it('a throwing redis leg no longer fails deletes or the trim', async () => {
    await store.upsertEvent(makeEvent())
    expect(await pgCount('events')).toBe(1)
    const redis = await seamRedis()
    const oom = async () => {
      throw new Error("OOM command not allowed when used memory > 'maxmemory'")
    }
    redis.del = oom
    redis.unlink = oom
    redis.multi = () => {
      throw new Error("OOM command not allowed when used memory > 'maxmemory'")
    }
    await expect(store.deleteEvent(URI)).resolves.toBeUndefined()
    expect(await pgCount('events')).toBe(0)
    await expect(store.trimStore(Date.now())).resolves.toBeUndefined()
  })

  it('a cold pg outage (getDb itself rejects) still runs the redis trim', async () => {
    // Regression: resolving getDb() ahead of the legs skipped the redis trim
    // whenever migrations could not run — a pg outage then stopped the one
    // pass that drains the frozen keyspace's memory.
    const aged = makeTestEvent('did:plc:test', 'rk-aged', {
      name: 'Aged',
      createdAt: '2025-12-01T00:00:00.000Z',
      startsAt: '2026-01-01T00:00:00.000Z',
    })
    await seedServingOnly(() => store.upsertEvent(aged))
    expect(await store.redisCountEvents()).toBe(1)
    injectFailingDb()
    // Clear the cached migration promise so getDb() rejects outright instead
    // of handing back a client whose queries fail.
    delete (globalThis as Record<string, unknown>)[DB_MIGRATED_SEAM_KEY]
    const now = Date.parse('2026-11-01T00:00:00.000Z')
    await expect(store.trimStore(now)).rejects.toThrow('pg down')
    expect(await store.redisCountEvents()).toBe(0)
  })

  it('setMeta — the cron write probe — survives an OOM redis while pg serves', async () => {
    // The production wedge this change exists to end: the pipeline's write
    // probe goes through setMeta, and a redis at maxmemory must read as a
    // skipped leg, not a failed probe that stands the whole ingest down.
    const redis = await seamRedis()
    redis.hSet = async () => {
      throw new Error("OOM command not allowed when used memory > 'maxmemory'")
    }
    await expect(store.setMeta('lastRefreshedAt', '9')).resolves.toBeUndefined()
    expect(await store.getMeta('lastRefreshedAt')).toBe('9')
  })
})
