// Stays in apps/web while its subjects live in packages/core (VEN-1108): it
// holds the SQL plottable rule in parity with `isPlottable`, the JS one, and
// that one belongs to the map layer the front end renders. This is the only
// package that has both.
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { makeTestEvent } from '@onandon/events-core/test/event'
import { pgliteDb } from '@onandon/events-core/test/pglite'
import { isPlottable } from '#/lib/map/points'
import { applyMigrations } from '@onandon/events-core/test/migrations'
import {
  pgFacetCandidateEvents,
  pgLoadFeedPage,
  pgHasPlottableEvents,
  pgLoadMapEvents,
  pgRepoSweepCandidates,
} from '@onandon/events-core/db/reads'
import {
  pgAddKnownRepos,
  pgMarkRepoSynced,
  pgUpsertEvents,
  pgUpsertExtras,
} from '@onandon/events-core/db/writes'
import type { DbClient } from '@onandon/events-core/db/schema'
import type { EventLocation } from '#/lib/events/types'

// What leaves the database for the readers that scan many rows, and what a
// no-op resync writes back. These are the paths where a database's transfer
// allowance goes, so the bound itself is what is under test.

const NOW = Date.parse('2026-11-01T00:00:00.000Z')
const CUTOFF = NOW - 365 * 24 * 60 * 60 * 1000
const BERLIN: EventLocation = {
  name: 'Berghain',
  latitude: '52.51',
  longitude: '13.44',
}

let pg: PGlite
let db: DbClient

function event(rkey: string, startsAt: string, locations: EventLocation[]) {
  return makeTestEvent('did:plc:alpha', rkey, {
    name: `Event ${rkey}`,
    description: 'x'.repeat(5000),
    startsAt,
    locations,
    tags: ['choir'],
    uris: [{ uri: 'https://example.com/tickets' }],
  })
}

// A database per suite: the map suite asserts exact counts, so one suite's rows
// must not reach another.
function useFreshDb() {
  beforeAll(async () => {
    pg = new PGlite()
    db = pgliteDb(pg)
    await applyMigrations(pg)
  })

  afterAll(async () => {
    await pg.close()
  })
}

describe('pgLoadMapEvents', () => {
  useFreshDb()

  const fixtures = [
    event('soon', '2026-11-02T00:00:00.000Z', [BERLIN]),
    {
      ...event('later', '2026-11-03T00:00:00.000Z', [BERLIN]),
      mode: 'inperson' as const,
    },
    event('past', '2026-10-30T00:00:00.000Z', [BERLIN]),
    event('online', '2026-11-02T12:00:00.000Z', []),
    event('sentinel', '2026-11-04T00:00:00.000Z', [
      { latitude: '0', longitude: '0' },
    ]),
    event('offworld', '2026-11-05T00:00:00.000Z', [
      { latitude: '95', longitude: '13' },
    ]),
    event('garbled', '2026-11-06T00:00:00.000Z', [
      { latitude: 'north', longitude: '13' },
    ]),
    event('second', '2026-11-07T00:00:00.000Z', [
      { latitude: '0', longitude: '0' },
      BERLIN,
    ]),
  ]

  beforeAll(async () => {
    await pgUpsertEvents(db, fixtures)
    await pgUpsertExtras(
      db,
      { did: 'did:plc:alpha', rkey: 'soon' },
      { artists: [{ name: 'Barbieri', order: 0 }] },
    )
  })

  it('returns every plottable row in feed order', async () => {
    const read = await pgLoadMapEvents(db, {}, NOW, CUTOFF)
    expect(read.events.map((e) => e.rkey).slice(0, 2)).toEqual([
      'soon',
      'later',
    ])
    expect(read.events).toHaveLength(fixtures.filter(isPlottable).length)
  })

  it('limits rows and counts to the given repos', async () => {
    const theirs = await pgLoadMapEvents(db, {}, NOW, CUTOFF, ['did:plc:alpha'])
    expect(theirs.matched).toBe(fixtures.length)
    const nobody = await pgLoadMapEvents(db, {}, NOW, CUTOFF, [
      'did:plc:someone-else',
    ])
    expect(nobody).toEqual({ events: [], matched: 0, plottable: 0 })
    expect(await pgLoadMapEvents(db, {}, NOW, CUTOFF, [])).toEqual({
      events: [],
      matched: 0,
      plottable: 0,
    })
  })

  it('says whether any of the given repos has a plottable event', async () => {
    expect(await pgHasPlottableEvents(db, ['did:plc:alpha'], CUTOFF)).toBe(true)
    expect(
      await pgHasPlottableEvents(db, ['did:plc:someone-else'], CUTOFF),
    ).toBe(false)
    expect(await pgHasPlottableEvents(db, [], CUTOFF)).toBe(false)
  })

  it('counts the whole match set', async () => {
    const read = await pgLoadMapEvents(db, {}, NOW, CUTOFF)
    expect(read.matched).toBe(fixtures.length)
    expect(read.plottable).toBe(fixtures.filter(isPlottable).length)
  })

  it('agrees with the feed about what matches', async () => {
    for (const filters of [
      { tag: ['choir'] },
      { tag: ['techno'] },
      { q: 'soon' },
      { lat: 52.5, lng: 13.4, radius: 50 },
      { artist: 'barbieri' },
      { artist: 'nobody' },
      { location: 'berghain' },
      { mode: 'inperson' },
    ]) {
      const feed = await pgLoadFeedPage(db, filters, {}, NOW, CUTOFF)
      const read = await pgLoadMapEvents(db, filters, NOW, CUTOFF)
      expect(read.matched).toBe(feed.matched)
    }
  })

  it('reads an artist filter through the sidecar', async () => {
    const read = await pgLoadMapEvents(db, { artist: 'barbieri' }, NOW, CUTOFF)
    expect(read.events.map((e) => e.rkey)).toEqual(['soon'])
  })

  it('leaves descriptions, links and media in the database', async () => {
    const [first] = (await pgLoadMapEvents(db, {}, NOW, CUTOFF)).events
    expect(first).not.toHaveProperty('description')
    expect(first).toHaveProperty('uris', [])
    expect(first).toMatchObject({
      name: 'Event soon',
      startsAt: fixtures[0].startsAt,
    })
    expect(first.locations).toEqual([expect.objectContaining(BERLIN)])
  })
})

describe('pgFacetCandidateEvents', () => {
  useFreshDb()

  it('returns what the pickers read, without the prose', async () => {
    await pgUpsertEvents(db, [
      event('soon', '2026-11-02T00:00:00.000Z', [BERLIN]),
    ])
    await pgUpsertExtras(
      db,
      { did: 'did:plc:alpha', rkey: 'soon' },
      { artists: [{ name: 'Barbieri', order: 0 }] },
    )
    const browse = await pgFacetCandidateEvents(db, '', 100, NOW, CUTOFF)
    const soon = browse.find((e) => e.rkey === 'soon')
    expect(soon).not.toHaveProperty('description')
    expect(soon?.tags).toEqual(['choir'])
    expect(soon?.locations).toHaveLength(1)
    expect(soon?.artists?.map((a) => a.name)).toEqual(['Barbieri'])
  })
})

describe('pgRepoSweepCandidates', () => {
  useFreshDb()

  const dids = (rows: { did: string }[]) => rows.map((r) => r.did).sort()

  beforeAll(async () => {
    await pgAddKnownRepos(db, ['did:plc:new'])
    await pgMarkRepoSynced(db, 'did:plc:fresh', 9_000)
    await pgMarkRepoSynced(db, 'did:plc:stale', 1_000)
    await pgMarkRepoSynced(db, 'did:plc:staler', 500)
  })

  it('returns the stalest due repos, never-synced first, up to the limit', async () => {
    const rows = await pgRepoSweepCandidates(db, [], 5_000, 2)
    expect(rows).toEqual(
      expect.arrayContaining([
        { did: 'did:plc:new' },
        { did: 'did:plc:staler', syncedAtMs: 500 },
      ]),
    )
    expect(rows).toHaveLength(2)
  })

  it('leaves out repos synced within the window', async () => {
    const rows = await pgRepoSweepCandidates(db, [], 5_000, 50)
    expect(dids(rows)).toEqual([
      'did:plc:new',
      'did:plc:stale',
      'did:plc:staler',
    ])
  })

  it('always carries the seeds with their sync times', async () => {
    const rows = await pgRepoSweepCandidates(db, ['did:plc:fresh'], 5_000, 1)
    expect(rows).toContainEqual({ did: 'did:plc:fresh', syncedAtMs: 9_000 })
    expect(rows).toHaveLength(2)
  })
})

describe('pgUpsertEvents on a resync', () => {
  useFreshDb()

  const version = async (rkey: string) => {
    const { rows } = await db.query<{ xmin: string; updated_at: string }>(
      `select xmin::text as xmin, updated_at::text as updated_at
       from events where rkey = $1`,
      [rkey],
    )
    return rows[0]
  }

  it('does not rewrite a row that arrives unchanged', async () => {
    const row = event('steady', '2026-11-02T00:00:00.000Z', [BERLIN])
    await pgUpsertEvents(db, [row])
    const before = await version('steady')
    await pgUpsertEvents(db, [{ ...row }])
    expect(await version('steady')).toEqual(before)
  })

  it('still writes a row that changed', async () => {
    const row = event('edited', '2026-11-02T00:00:00.000Z', [BERLIN])
    await pgUpsertEvents(db, [row])
    const before = await version('edited')
    await pgUpsertEvents(db, [{ ...row, name: 'Renamed' }])
    expect((await version('edited')).xmin).not.toBe(before.xmin)
    const { rows } = await db.query<{ name: string }>(
      `select payload->>'name' as name from events where rkey = 'edited'`,
    )
    expect(rows[0].name).toBe('Renamed')
  })
})
