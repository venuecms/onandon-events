import { beforeEach, describe, expect, it } from 'vitest'
import { makeTestEvent } from '../test/event.ts'
import { clearDbSeam, injectFailingDb } from '../test/pglite.ts'
import { freshStore } from '../test/store-seams.ts'
import { usePgStore } from '../test/store-fixture.ts'
import type * as StoreModule from './store.ts'
import type { DbClient } from '../db/migrations.ts'

// The store's connection seam. Postgres holds the events, and since VEN-980
// there is no second leg behind it: a failed read or write surfaces as a
// failure rather than quietly answering from somewhere else, and a process
// with no DATABASE_URL is a misconfiguration rather than an empty store.
//
// That distinction is the whole point of deleting the redis leg. A silent
// fallback reads to the ingest pipeline exactly like a network with no
// events — it stamps cursors and revs over a store it never actually wrote
// to, which is unrecoverable behind the rev-skip.

const NOW = Date.parse('2026-11-01T00:00:00.000Z')

let db: DbClient
let store: typeof StoreModule

const URI = 'at://did:plc:test/community.lexicon.calendar.event/rk1'

const EVENT = makeTestEvent('did:plc:test', 'rk1', {
  name: 'Event',
  createdAt: '2026-08-01T00:00:00.000Z',
  startsAt: '2026-11-05T20:00:00.000Z',
})

const pgStore = usePgStore({ nowMs: NOW })

beforeEach(() => {
  db = pgStore()
})

// Both legs of what is *left* in redis (a client, or the in-process memory
// twin for a dev box without one), to prove the event paths never consult
// either of them.
describe.each(['memory', 'redis'] as const)(
  'with a database configured (%s social leg)',
  (leg) => {
    beforeEach(async () => {
      store = await freshStore(leg)
    })

    it('events, state, and presence all round-trip through Postgres', async () => {
      await store.upsertEvents([EVENT])
      const { rows } = await db.query<{ uri: string; tags: string[] }>(
        `select uri, tags from events`,
      )
      expect(rows).toEqual([{ uri: URI, tags: [] }])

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
      expect(
        await store.getRepoStates(['did:plc:test', 'did:plc:none']),
      ).toEqual({
        'did:plc:test': {
          pds: 'https://pds.example',
          pdsAt: 7,
          rev: 'aaa',
          gen: 2,
          presenceFailed: true,
        },
      })
      await store.setVenuePresence('did:plc:test', '{"name":"Atonal"}')
      expect(await store.getVenuePresence('did:plc:test')).toBe(
        '{"name":"Atonal"}',
      )
    })

    it('a page is exact, with no index-readiness decline', async () => {
      await store.upsertEvents([EVENT])
      const page = await store.loadFeedPage({}, {}, NOW)
      expect(page.events.map((e) => e.uri)).toEqual([URI])
      expect(page.matchedExact).toBe(true)
      expect(page.matched).toBe(1)
      expect(page.total).toBe(1)
      const venue = await store.loadVenueEventsPage('did:plc:test', {}, NOW)
      expect(venue.events.map((e) => e.uri)).toEqual([URI])
      expect(venue.matched).toBe(1)
    })

    it('a write failure propagates instead of being swallowed', async () => {
      await store.setMeta('warm', '1')
      injectFailingDb()
      await expect(store.upsertEvents([EVENT])).rejects.toThrow('pg down')
    })

    it('a read failure propagates — no silent answer from elsewhere', async () => {
      await store.setMeta('warm', '1')
      injectFailingDb()
      await expect(store.loadAllEvents()).rejects.toThrow('pg down')
      await expect(store.countEvents()).rejects.toThrow('pg down')
      await expect(store.loadFeedPage({}, {}, Date.now())).rejects.toThrow(
        'pg down',
      )
      await expect(store.getMeta('jetstreamCursor')).rejects.toThrow('pg down')
    })

    it('a trim failure propagates, so the sweep reports it and retries', async () => {
      await store.setMeta('warm', '1')
      injectFailingDb()
      await expect(store.trimStore(Date.now())).rejects.toThrow('pg down')
    })

    it('the social log still drains when the event DELETE fails', async () => {
      // The two legs are independent on purpose: a pg trim failure is a
      // query_timeout on a big delete backlog, and sequencing the social
      // passes behind it would stop the log draining on exactly the sweeps
      // where that matters.
      await store.upsertEvents([EVENT])
      await store.upsertRsvpActivity(
        {
          actor: 'did:plc:rsvper',
          rkey: 'r1',
          uri: URI,
          status: 'going',
          // Behind the horizon, so the age-out pass is what claims it.
          createdAt: '2020-01-01T00:00:00.000Z',
        },
        NOW,
      )
      expect(await store.loadSocialActivity()).toHaveLength(1)
      injectFailingDb()
      await expect(store.trimStore(NOW)).rejects.toThrow('pg down')
      expect(await store.loadSocialActivity()).toEqual([])
    })
  },
)

describe('without a database', () => {
  beforeEach(async () => {
    // Through freshStore, so the stub lands before db/client.ts reads
    // DATABASE_URL at module scope. Stubbed after the import it would be
    // invisible, and a developer with a reachable DATABASE_URL (which the
    // README now tells them to export) would have this suite migrate and
    // write fixture rows into their real database.
    store = await freshStore('redis', { DATABASE_URL: '' })
    clearDbSeam()
  })

  it('every event path fails loudly rather than reading as an empty store', async () => {
    const required = /DATABASE_URL must be set/
    await expect(store.loadAllEvents()).rejects.toThrow(required)
    await expect(store.countEvents()).rejects.toThrow(required)
    await expect(store.upsertEvents([EVENT])).rejects.toThrow(required)
    await expect(store.setMeta('lastReplayEnd', '1')).rejects.toThrow(required)
    await expect(store.getKnownRepos()).rejects.toThrow(required)
    await expect(store.trimStore(Date.now())).rejects.toThrow(required)
  })

  it('the ingest lease still answers — it is redis state, not event state', async () => {
    expect(await store.acquireIngestLease(1000)).toBe('acquired')
    expect(await store.isIngestLeaseHeld()).toBe(true)
    await store.releaseIngestLease()
    expect(await store.isIngestLeaseHeld()).toBe(false)
  })
})
