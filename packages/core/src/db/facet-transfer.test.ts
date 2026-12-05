import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FACET_KINDS, collectFacetOptions } from '../events/filter.ts'
import { makeTestEvent } from '../test/event.ts'
import { applyMigrations } from '../test/migrations.ts'
import { pgliteDb } from '../test/pglite.ts'
import { pgFacetCandidateEvents, pgFacetCandidates } from './reads.ts'
import { pgUpsertEvents, pgUpsertExtras } from './writes.ts'
import type { DbClient } from './schema.ts'
import type { FacetKind } from '../events/filter.ts'

// The pickers scan up to a thousand events per keystroke, so what leaves the
// database per candidate is the bound under test — and the options the cut
// answers with have to be the ones the whole-event read answered with.

const NOW = Date.parse('2026-11-01T00:00:00.000Z')
const CUTOFF = NOW - 365 * 24 * 60 * 60 * 1000
const QUERIES = ['', 'choir', 'malm', 'barbieri', 'nothing-matches-this']

const BERGHAIN = {
  name: 'Berghain',
  street: 'Am Wriezener Bahnhof',
  locality: 'Berlin',
  region: 'Berlin',
  country: 'DE',
  postalCode: '10243',
  latitude: '52.5149',
  longitude: '13.4431',
  uri: 'https://www.berghain.berlin',
  fsqPlaceId: '4adcda01f964a520a73421e3',
  h3: '871f1d4ccffffff',
}

const INTIMAN = {
  name: 'Inkonst',
  street: 'Bergsgatan 29',
  locality: 'Malmö',
  country: 'SE',
  postalCode: '21454',
  latitude: '55.5976',
  longitude: '12.9966',
}

const FIXTURES = [
  makeTestEvent('did:plc:alpha', 'choir', {
    name: 'Choir Night',
    description: 'x'.repeat(4000),
    startsAt: '2026-11-02T19:00:00.000Z',
    locations: [{ latitude: '52.5149', longitude: '13.4431' }, BERGHAIN],
    tags: ['Choir', 'Ambient'],
    uris: [{ uri: 'https://example.com/tickets' }],
    artists: [{ name: 'Kali Malone', order: 0, url: 'https://kalimalone.com' }],
  }),
  makeTestEvent('did:plc:beta', 'rave', {
    name: 'Warehouse Rave',
    description: 'x'.repeat(4000),
    startsAt: '2026-10-20T22:00:00.000Z',
    locations: [INTIMAN],
    tags: ['Techno'],
    artists: [{ name: 'DJ X', order: 0 }],
  }),
  makeTestEvent('did:plc:beta', 'undated', {
    name: 'Open Doors',
    locations: [
      { locality: 'Lund', latitude: '55.7047', longitude: '13.1910' },
    ],
  }),
]

function bytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value))
}

describe('facet candidate transfer', () => {
  let lite: PGlite
  let db: DbClient

  beforeAll(async () => {
    lite = new PGlite()
    db = pgliteDb(lite)
    await applyMigrations(lite)
    await pgUpsertEvents(db, FIXTURES)
    await pgUpsertExtras(
      db,
      { did: 'did:plc:beta', rkey: 'rave' },
      { artists: [{ name: 'Caterina Barbieri', order: 0 }] },
    )
  })

  afterAll(async () => {
    await lite.close()
  })

  it('answers every facet kind exactly as the whole-event read does', async () => {
    for (const facet of FACET_KINDS) {
      for (const q of QUERIES) {
        const whole = await pgFacetCandidateEvents(db, q, 100, NOW, CUTOFF)
        const cut = await pgFacetCandidates(db, facet, q, 100, NOW, CUTOFF)
        expect(collectFacetOptions(cut, facet, q, 20)).toEqual(
          collectFacetOptions(whole, facet, q, 20),
        )
      }
    }
  })

  it('leaves the fields the facet never reads in the database', async () => {
    const tag = await pgFacetCandidates(db, 'tag', '', 100, NOW, CUTOFF)
    expect(tag.flatMap((c) => c.tags)).toContain('Choir')
    expect(tag.flatMap((c) => c.locations)).toEqual([])
    expect(tag.flatMap((c) => c.artists ?? [])).toEqual([])

    const artist = await pgFacetCandidates(db, 'artist', '', 100, NOW, CUTOFF)
    expect(artist.flatMap((c) => c.artists ?? [])).toEqual([
      { name: 'Kali Malone', order: 0 },
      { name: 'Caterina Barbieri', order: 0 },
    ])
    expect(artist.flatMap((c) => c.tags)).toEqual([])
    expect(artist.flatMap((c) => c.locations)).toEqual([])

    const location = await pgFacetCandidates(
      db,
      'location',
      '',
      100,
      NOW,
      CUTOFF,
    )
    expect(location.flatMap((c) => c.tags)).toEqual([])
    expect(location.flatMap((c) => c.locations)).toContainEqual({
      name: 'Berghain',
      locality: 'Berlin',
      region: 'Berlin',
      country: 'DE',
    })

    const city = await pgFacetCandidates(db, 'city', '', 100, NOW, CUTOFF)
    expect(city.flatMap((c) => c.locations)).toContainEqual({
      locality: 'Berlin',
      latitude: '52.5149',
      longitude: '13.4431',
    })
  })

  // The location pickers answer with place names and coordinates themselves, so
  // their cut is the rest of the address; tag and artist leave the whole event
  // behind.
  const CUT_FACTOR: Record<FacetKind, number> = {
    tag: 4,
    artist: 3,
    location: 2,
    city: 2,
  }

  // The cut returns no uri but still selects one per row to dedupe the two
  // slices, so the bound has to count it.
  const URIS = FIXTURES.reduce((n, e) => n + bytes(e.uri), 0)

  it('transfers a fraction of what the whole-event read does', async () => {
    const whole = bytes(await pgFacetCandidateEvents(db, '', 100, NOW, CUTOFF))
    for (const facet of FACET_KINDS) {
      const cut = bytes(
        await pgFacetCandidates(db, facet, '', 100, NOW, CUTOFF),
      )
      expect((cut + URIS) * CUT_FACTOR[facet]).toBeLessThan(whole)
    }
  })
})
