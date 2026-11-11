import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { TEST_EVENT_COLLECTION, makeTestEvent as makeEvent } from '#/test/event'
import { pgliteDb } from '#/test/pglite'
import { toEventFilters } from '#/lib/events/filter'
import { atUri } from '#/lib/events/parse'
import { runMigrations } from './migrations'
import {
  pgCountEvents,
  pgDidsWithEvents,
  pgDidsWithExtras,
  pgEventPublisherDids,
  pgFacetCandidateEvents,
  pgGetVenuePresence,
  pgLoadAllEvents,
  pgLoadEventByUris,
  pgLoadCardEventsByDids,
  pgLoadCardEventsByUris,
  pgLoadCardEventsInScope,
  pgLoadEarlierCardEventsInScope,
  pgLoadTagsInScope,
  pgLoadEventIdentityByUris,
  pgLoadEventLocationsByUris,
  pgLoadEventUrisByDids,
  pgLoadEventsByUris,
  pgLoadFeedPage,
  pgLoadFollowCandidates,
  pgLoadModes,
  pgLoadVenueEventsPage,
} from './reads'
import {
  pgSetEventCid,
  pgSetVenuePresence,
  pgUpsertEvents,
  pgUpsertExtras,
} from './writes'
import type { DbClient } from './migrations'
import type { EventFilters, VenueEvent } from '#/lib/events/types'

// The SQL read path against a real (WASM) Postgres, seeded through the real
// writers — so what these tests prove is write/read agreement over the exact
// statements production runs, not two halves tested against their own
// assumptions.

const ALPHA = 'did:plc:alpha'
const BETA = 'did:plc:beta'

// The pinned clock every feed read uses: between the fixture's past and
// upcoming events.
const NOW_ISO = '2026-11-01T00:00:00.000Z'
const NOW = Date.parse(NOW_ISO)

// The serving horizon pinned safely before every fixture's orderScore clock
// (the oldest is UNDATED's createdAt, 2026-10-01), so these suites exercise
// the filters, not the horizon — the dedicated horizon block below pins its
// own cutoff between two events.
const CUTOFF = Date.parse('2026-09-01T00:00:00.000Z')

function uriOf(did: string, rkey: string): string {
  return atUri(did, TEST_EVENT_COLLECTION, rkey)
}

function urisOf(events: Pick<VenueEvent, 'uri'>[]): string[] {
  return events.map((e) => e.uri)
}

// Fixture world, in expected feed order under NOW (upcoming ascending with
// undated last, then past ascending; ties broken by uri):
//   choirA  (alpha, 2026-11-02, virtual, Berlin with coords, tag choir)
//   choirB  (alpha, 2026-11-02, same start — uri tiebreak)
//   garbage (beta,  2026-11-03, unparseable coordinates)
//   organ   (alpha, 2026-11-05, inperson, Malmö with coords, tags, record
//            artist Kali Malone, description)
//   undated (beta,  no startsAt)
//   rave    (beta,  2026-10-20, past, record artist DJ X overridden by the
//            extras sidecar's Caterina Barbieri)
const CHOIR_A = makeEvent(ALPHA, 'aa-choir', {
  name: 'Choir Night',
  startsAt: '2026-11-02T19:00:00.000Z',
  mode: 'virtual',
  tags: ['Choir'],
  locations: [
    {
      name: 'Philharmonie',
      locality: 'Berlin',
      latitude: '52.52',
      longitude: '13.405',
    },
  ],
})
const CHOIR_B = makeEvent(ALPHA, 'ab-choir2', {
  name: 'Choir Night B',
  startsAt: '2026-11-02T19:00:00.000Z',
  tags: ['choir'],
})
const GARBAGE = makeEvent(BETA, 'garbage', {
  name: 'Mystery Spot',
  startsAt: '2026-11-03T12:00:00.000Z',
  locations: [
    { name: 'Nowhere', latitude: 'abc', longitude: '13.0' },
    // Overflow exponent, rejected by the bounded coordinate grammar: must
    // read as coordinate-less instead of aborting the geo statement's cast.
    { name: 'Beyond', latitude: '1e999', longitude: '13.0' },
  ],
})
const ORGAN = makeEvent(ALPHA, 'organ', {
  name: 'Organ Recital',
  startsAt: '2026-11-05T20:00:00.000Z',
  mode: 'inperson',
  tags: ['Ambient', 'Drone'],
  description: 'Drone music in the cathedral',
  locations: [
    {
      name: 'Sankt Johannes',
      locality: 'Malmö',
      latitude: '55.6',
      longitude: '13.0',
    },
  ],
  artists: [{ name: 'Kali Malone', order: 0 }],
})
const UNDATED = makeEvent(BETA, 'undated', {
  name: 'Open Doors',
  locations: [{ locality: 'Lund' }],
})
const RAVE = makeEvent(BETA, 'rave', {
  name: 'Warehouse Rave',
  startsAt: '2026-10-20T22:00:00.000Z',
  locations: [{ name: 'Kraftwerk', locality: 'Hamburg' }],
  artists: [{ name: 'DJ X', order: 0 }],
})

const FEED_ORDER = [CHOIR_A, CHOIR_B, GARBAGE, ORGAN, UNDATED, RAVE]

async function feedPage(
  db: DbClient,
  filters: EventFilters,
  opts: { cursor?: string | null; limit?: number } = {},
) {
  return pgLoadFeedPage(db, filters, opts, NOW, CUTOFF)
}

describe('postgres read path', () => {
  let lite: PGlite
  let db: DbClient

  beforeAll(async () => {
    lite = new PGlite()
    db = pgliteDb(lite)
    await runMigrations(db)
    await pgUpsertEvents(db, FEED_ORDER)
    await pgUpsertExtras(
      db,
      { did: BETA, rkey: 'rave' },
      {
        artists: [{ name: 'Caterina Barbieri', order: 0 }],
        venueName: 'FRIM',
      },
    )
    await pgSetVenuePresence(db, ALPHA, '{"claimed":true}')
  })

  afterAll(async () => {
    await lite.close()
  })

  describe('pgLoadFeedPage', () => {
    it('serves the unfiltered feed in feed order with exact summary fields', async () => {
      const page = await feedPage(db, {})
      expect(urisOf(page.events)).toEqual(urisOf(FEED_ORDER))
      expect(page.nextCursor).toBeNull()
      expect(page.matched).toBe(6)
      expect(page.matchedExact).toBe(true)
      expect(page.total).toBe(6)
      expect(page.modes).toEqual(['inperson', 'virtual'])
    })

    it('paginates by keyset across every bucket boundary without skips or repeats', async () => {
      // One event per page forces the cursor to land on every position:
      // the equal-start tie, the dated→undated edge, and the
      // upcoming→past bucket crossing.
      const walked: string[] = []
      let cursor: string | null = null
      for (let i = 0; i < 10 && walked.length < 12; i++) {
        const page = await feedPage(db, {}, { cursor, limit: 1 })
        walked.push(...urisOf(page.events))
        cursor = page.nextCursor
        if (!cursor) break
      }
      expect(walked).toEqual(urisOf(FEED_ORDER))
      expect(cursor).toBeNull()
    })

    it('keeps the full match count on cursor pages and the summary off them', async () => {
      const first = await feedPage(db, {}, { limit: 2 })
      expect(urisOf(first.events)).toEqual([CHOIR_A.uri, CHOIR_B.uri])
      expect(first.nextCursor).not.toBeNull()
      const second = await feedPage(
        db,
        {},
        { cursor: first.nextCursor, limit: 2 },
      )
      expect(urisOf(second.events)).toEqual([GARBAGE.uri, ORGAN.uri])
      expect(second.matched).toBe(6)
      expect(second.matchedExact).toBe(true)
      expect(second.modes).toEqual([])
    })

    it('matches query tokens as prefixes of indexed tokens', async () => {
      const page = await feedPage(db, { q: 'berl' })
      expect(urisOf(page.events)).toEqual([CHOIR_A.uri])
      // Mid-token is not a match — the as-you-type rule.
      expect((await feedPage(db, { q: 'rlin' })).events).toEqual([])
    })

    it('finds description-only matches — the search the redis store had to drop', async () => {
      const page = await feedPage(db, { q: 'cathedral' })
      expect(urisOf(page.events)).toEqual([ORGAN.uri])
      expect(page.matched).toBe(1)
    })

    it('finds sidecar-only artists, joined across both haystack halves', async () => {
      expect(urisOf((await feedPage(db, { q: 'barbieri' })).events)).toEqual([
        RAVE.uri,
      ])
      // One token from the record, one only in the sidecar: the joined
      // search_text is what lets them AND onto the same row.
      expect(
        urisOf((await feedPage(db, { q: 'barbieri warehouse' })).events),
      ).toEqual([RAVE.uri])
    })

    it('overlays sidecar artists onto returned events', async () => {
      const page = await feedPage(db, { q: 'warehouse' })
      expect(page.events[0]?.artists?.map((a) => a.name)).toEqual([
        'Caterina Barbieri',
      ])
    })

    it('filters by tag and mode case-insensitively', async () => {
      expect(
        urisOf(
          (await feedPage(db, { tag: ['ambient', 'CHOIR'] })).events,
        ).sort(),
        'any of the tags',
      ).toEqual(
        urisOf([
          ...(await feedPage(db, { tag: ['ambient'] })).events,
          ...(await feedPage(db, { tag: ['choir'] })).events,
        ]).sort(),
      )
      expect(urisOf((await feedPage(db, { tag: ['ambient'] })).events)).toEqual(
        [ORGAN.uri],
      )
      expect(urisOf((await feedPage(db, { tag: ['CHOIR'] })).events)).toEqual([
        CHOIR_A.uri,
        CHOIR_B.uri,
      ])
      expect(urisOf((await feedPage(db, { mode: 'INPERSON' })).events)).toEqual(
        [ORGAN.uri],
      )
    })

    it('filters by artist under the merged-sidecar rule', async () => {
      // Record-only artist on an event with no sidecar: matches.
      expect(
        urisOf((await feedPage(db, { artist: 'Kali Malone' })).events),
      ).toEqual([ORGAN.uri])
      // The sidecar replaced the record's DJ X, so the record credit no
      // longer matches.
      expect((await feedPage(db, { artist: 'DJ X' })).events).toEqual([])
      expect(
        urisOf((await feedPage(db, { artist: 'caterina barbieri' })).events),
      ).toEqual([RAVE.uri])
    })

    it('filters by location substring over the locationText fields', async () => {
      expect(urisOf((await feedPage(db, { location: 'malm' })).events)).toEqual(
        [ORGAN.uri],
      )
      // Substring, not prefix — 'erlin' is inside 'Berlin'.
      expect(
        urisOf((await feedPage(db, { location: 'erlin' })).events),
      ).toEqual([CHOIR_A.uri])
      // LIKE wildcards in the input are literals, not patterns.
      expect((await feedPage(db, { location: '%' })).events).toEqual([])
    })

    it('filters by radius with the exact haversine, ignoring unparseable coordinates', async () => {
      // Near Malmö: only the organ recital is in range — Berlin is ~500 km
      // out, Hamburg and Lund carry no coordinates, and GARBAGE's 'abc'
      // latitude and grammar-valid-but-overflowing '1e999' both read as
      // coordinate-less instead of failing the statement.
      const near = await feedPage(db, { lat: 55.61, lng: 13.01 })
      expect(urisOf(near.events)).toEqual([ORGAN.uri])
      // A radius wide enough for Berlin pulls the choir night in too.
      const wide = await feedPage(db, { lat: 55.61, lng: 13.01, radius: 600 })
      expect(urisOf(wide.events)).toEqual([CHOIR_A.uri, ORGAN.uri])
      // A radius too wide for grid-cell narrowing exercises the bare
      // haversine path over every row — including the hostile coordinates.
      const country = await feedPage(db, {
        lat: 55.61,
        lng: 13.01,
        radius: 999999,
      })
      expect(urisOf(country.events)).toEqual([CHOIR_A.uri, ORGAN.uri])
    })

    it('answers non-ASCII location filters with JS folding on both legs', async () => {
      // SQL lower() under a C-style locale leaves 'Malmö' unfolded; the
      // locations_text column is folded by JS toLowerCase at write time so
      // the typed-lowercase filter matches.
      const page = await feedPage(db, { location: 'malmö' })
      expect(urisOf(page.events)).toEqual([ORGAN.uri])
    })

    it('answers hostile filter values as no-match instead of aborting', async () => {
      const nul = String.fromCharCode(0)
      expect((await feedPage(db, { tag: [`${nul}choir`] })).matched).toBe(0)
      expect((await feedPage(db, { mode: `in${nul}person` })).matched).toBe(0)
      expect((await feedPage(db, { artist: `dj${nul}` })).matched).toBe(0)
      expect((await feedPage(db, { location: `malm${nul}` })).matched).toBe(0)
      // One token past the tsquery lexeme cap can match nothing — answered
      // as empty instead of letting to_tsquery error.
      expect((await feedPage(db, { q: 'a'.repeat(3000) })).matched).toBe(0)
      expect(await pgLoadEventsByUris(db, [`at://x${nul}`], CUTOFF)).toEqual([])
      // Crafted cursor timestamps inside JS Date range but outside the
      // 4-digit-year ISO range (toISOString renders '+011476-…', which
      // Postgres rejects) must clamp to the infinity sentinels instead of
      // aborting the statement.
      const farFuture = await feedPage(
        db,
        {},
        { cursor: `v1|${NOW}|1|300000000000000|at://a` },
      )
      expect(farFuture.matchedExact).toBe(true)
      const farPast = await feedPage(
        db,
        {},
        { cursor: `v1|${NOW}|0|-300000000000000|at://a` },
      )
      expect(farPast.matchedExact).toBe(true)
    })

    it('returns an empty page with the real totals when nothing matches', async () => {
      const page = await feedPage(db, { q: 'zzznothing' })
      expect(page.events).toEqual([])
      expect(page.matched).toBe(0)
      expect(page.matchedExact).toBe(true)
      expect(page.total).toBe(6)
      expect(page.nextCursor).toBeNull()
    })
  })

  describe('pgLoadVenueEventsPage', () => {
    it("serves one repo's events in feed order with its total", async () => {
      const page = await pgLoadVenueEventsPage(db, ALPHA, {}, NOW, CUTOFF)
      expect(urisOf(page.events)).toEqual([CHOIR_A.uri, CHOIR_B.uri, ORGAN.uri])
      expect(page.matched).toBe(3)
      expect(page.nextCursor).toBeNull()
    })

    it('paginates with the feed cursor', async () => {
      const first = await pgLoadVenueEventsPage(
        db,
        ALPHA,
        { limit: 2 },
        NOW,
        CUTOFF,
      )
      expect(urisOf(first.events)).toEqual([CHOIR_A.uri, CHOIR_B.uri])
      expect(first.matched).toBe(3)
      const rest = await pgLoadVenueEventsPage(
        db,
        ALPHA,
        { cursor: first.nextCursor, limit: 2 },
        NOW,
        CUTOFF,
      )
      expect(urisOf(rest.events)).toEqual([ORGAN.uri])
      expect(rest.nextCursor).toBeNull()
    })

    it('answers an unknown or blank repo with an empty page', async () => {
      const unknown = await pgLoadVenueEventsPage(
        db,
        'did:plc:nobody',
        {},
        NOW,
        CUTOFF,
      )
      expect(unknown).toEqual({ events: [], nextCursor: null, matched: 0 })
      const blank = await pgLoadVenueEventsPage(db, '  ', {}, NOW, CUTOFF)
      expect(blank).toEqual({ events: [], nextCursor: null, matched: 0 })
    })
  })

  describe('search and facet candidates', () => {
    it('text search returns every match with artists joined', async () => {
      const choir = (await feedPage(db, { q: 'choir' })).events
      expect(new Set(urisOf(choir))).toEqual(
        new Set([CHOIR_A.uri, CHOIR_B.uri]),
      )
      const rave = (await feedPage(db, { q: 'barbieri' })).events
      expect(rave[0]?.artists?.map((a) => a.name)).toEqual([
        'Caterina Barbieri',
      ])
    })

    it('text search with no usable tokens returns everything', async () => {
      expect((await feedPage(db, { q: '...' })).matched).toBe(6)
    })

    it('pgFacetCandidateEvents browses upcoming soonest-first, topped up with recent past', async () => {
      const slice = await pgFacetCandidateEvents(db, '', 3, NOW, CUTOFF)
      expect(urisOf(slice)).toEqual([CHOIR_A.uri, CHOIR_B.uri, GARBAGE.uri])
      // Enough room for every upcoming event (undated included) plus the
      // most recent past one.
      const all = await pgFacetCandidateEvents(db, '', 10, NOW, CUTOFF)
      expect(urisOf(all)).toEqual(urisOf(FEED_ORDER))
    })

    it('pgFacetCandidateEvents caps query matches', async () => {
      const capped = await pgFacetCandidateEvents(db, 'choir', 1, NOW, CUTOFF)
      expect(capped.length).toBe(1)
    })
  })

  describe('point lookups', () => {
    it('pgLoadEventsByUris returns input order, deduped, misses dropped, artists joined', async () => {
      const events = await pgLoadEventsByUris(
        db,
        [RAVE.uri, CHOIR_A.uri, RAVE.uri, uriOf(BETA, 'missing')],
        CUTOFF,
      )
      expect(urisOf(events)).toEqual([RAVE.uri, CHOIR_A.uri])
      expect(events[0].artists?.map((a) => a.name)).toEqual([
        'Caterina Barbieri',
      ])
    })

    it('pgLoadEventByUris returns the first candidate that exists', async () => {
      const hit = await pgLoadEventByUris(
        db,
        [uriOf(ALPHA, 'missing'), ORGAN.uri],
        CUTOFF,
      )
      expect(hit?.uri).toBe(ORGAN.uri)
      expect(
        await pgLoadEventByUris(db, [uriOf(ALPHA, 'missing')], CUTOFF),
      ).toBeNull()
      expect(await pgLoadEventByUris(db, [], CUTOFF)).toBeNull()
    })

    it('pgLoadEventLocationsByUris reads only the repo and its locations', async () => {
      const rows = await pgLoadEventLocationsByUris(db, [ORGAN.uri], CUTOFF)
      expect(rows).toEqual([{ did: ALPHA, locations: ORGAN.locations }])
    })

    it('pgLoadEventIdentityByUris adds the payload uris, array-guarded', async () => {
      // `uris` comes out of the payload jsonb; a row that never carried the
      // field (or carries junk — see the jsonb_typeof guard) reads as [].
      const rows = await pgLoadEventIdentityByUris(db, [ORGAN.uri], CUTOFF)
      expect(rows).toEqual([
        { did: ALPHA, locations: ORGAN.locations, uris: [] },
      ])
    })

    it('card readers leave the prose and links in the database', async () => {
      const [byUri] = await pgLoadCardEventsByUris(db, [ORGAN.uri], CUTOFF)
      const page = await feedPage(db, { artist: 'Kali Malone' })
      const venue = await pgLoadVenueEventsPage(db, ALPHA, {}, NOW, CUTOFF)
      const shown = venue.events.find((e) => e.uri === ORGAN.uri)
      for (const card of [byUri, page.events[0], shown]) {
        expect(card).toMatchObject({ uri: ORGAN.uri, name: ORGAN.name })
        expect(card).not.toHaveProperty('description')
        expect(card).toHaveProperty('uris', [])
      }
    })

    it('every reader overlays the sidecar venue name, not just the feed', async () => {
      // The URI-keyed readers spell their select by hand, so a column added
      // beside the artists is exactly what gets left out of it — and the
      // symptom is the event page and the feed disagreeing about the same
      // event while both look fine on their own (VEN-1027).
      const [byUris] = await pgLoadEventsByUris(db, [RAVE.uri], CUTOFF)
      expect(byUris.venueName).toBe('FRIM')
      expect((await pgLoadEventByUris(db, [RAVE.uri], CUTOFF))?.venueName).toBe(
        'FRIM',
      )
      const feed = await feedPage(db, {})
      const inFeed = feed.events.find((e) => e.uri === RAVE.uri)
      expect(inFeed?.venueName).toBe('FRIM')
    })
  })

  describe('per-repo reads', () => {
    it('pgLoadEventUrisByDids answers every asked repo, in start order', async () => {
      const byDid = await pgLoadEventUrisByDids(
        db,
        [ALPHA, 'did:plc:nobody', ` ${BETA} `],
        CUTOFF,
      )
      expect(byDid.get(ALPHA)).toEqual([CHOIR_A.uri, CHOIR_B.uri, ORGAN.uri])
      expect(byDid.get('did:plc:nobody')).toEqual([])
      expect(byDid.get(BETA)).toEqual([RAVE.uri, GARBAGE.uri, UNDATED.uri])
    })

    it('pgLoadEventUrisByDids keeps one URI past perDidLimit so the cap stays a verdict', async () => {
      const byDid = await pgLoadEventUrisByDids(db, [ALPHA], CUTOFF, {
        perDidLimit: 1,
      })
      expect(byDid.get(ALPHA)).toEqual([CHOIR_A.uri, CHOIR_B.uri])
    })

    it('pgDidsWithEvents answers existence for the asked set only', async () => {
      const has = await pgDidsWithEvents(db, [ALPHA, 'did:plc:nobody'], CUTOFF)
      expect(has).toEqual(new Set([ALPHA]))
      expect(await pgDidsWithEvents(db, [], CUTOFF)).toEqual(new Set())
    })

    it('pgDidsWithExtras answers the sidecar gate for the asked set', async () => {
      // The gate onboarding's packs now apply, which the Follow Suggestions
      // always did (VEN-1046). BETA is the only repo the fixture wrote a
      // sidecar for, and ALPHA publishes plenty of events without one — so
      // this must not degrade into "the index knows this publisher".
      const has = await pgDidsWithExtras(db, [ALPHA, BETA, 'did:plc:nobody'])
      expect(has).toEqual(new Set([BETA]))
      expect(await pgDidsWithExtras(db, [])).toEqual(new Set())
      // Padded like every other DID-keyed read, so a caller holding a
      // whitespace-padded DID finds the row the writer wrote.
      expect(await pgDidsWithExtras(db, [` ${BETA} `])).toEqual(new Set([BETA]))
    })

    it('pgDidsWithExtras agrees with the whole-table gate the rail reads', async () => {
      // One rule, two readers: pgLoadFollowCandidates groups `event_extras`
      // by did for the rail, and this narrows the same membership to a set.
      // They cannot be allowed to drift, or /welcome offers a venue the
      // panel beside it refuses.
      const candidates = await pgLoadFollowCandidates(db, null, 100, CUTOFF)
      const dids = candidates.map((c) => c.did)
      expect(await pgDidsWithExtras(db, [ALPHA, BETA])).toEqual(new Set(dids))
    })
  })

  describe('counts, modes, presence', () => {
    it('pgCountEvents counts rows', async () => {
      expect(await pgCountEvents(db, CUTOFF)).toBe(6)
    })

    it('pgLoadModes lists the distinct modes sorted', async () => {
      expect(await pgLoadModes(db, CUTOFF)).toEqual(['inperson', 'virtual'])
    })

    it('pgEventPublisherDids lists every publisher, busiest first', async () => {
      // Equal counts, so the tiebreak orders by did. Both have to be named:
      // a publisher missing here can never contribute a friend card.
      expect(await pgEventPublisherDids(db, CUTOFF, 100, NOW)).toEqual([
        ALPHA,
        BETA,
      ])
    })

    it('pgLoadAllEvents returns the whole store with artists joined', async () => {
      const all = await pgLoadAllEvents(db, CUTOFF)
      expect(all.length).toBe(6)
      const rave = all.find((e) => e.uri === RAVE.uri)
      expect(rave?.artists?.map((a) => a.name)).toEqual(['Caterina Barbieri'])
    })

    it('pgGetVenuePresence round-trips the serialized record', async () => {
      expect(await pgGetVenuePresence(db, ALPHA)).toBe('{"claimed":true}')
      expect(await pgGetVenuePresence(db, BETA)).toBeNull()
    })

    it('pgGetVenuePresence keys on the trimmed did, like every other presence leg', async () => {
      expect(await pgGetVenuePresence(db, ` ${ALPHA} `)).toBe(
        '{"claimed":true}',
      )
      expect(await pgGetVenuePresence(db, '  ')).toBeNull()
    })
  })
})

describe('serving horizon', () => {
  let lite: PGlite
  let db: DbClient

  // Cutoff between the two fixtures' orderScore clocks: redis would have
  // trimmed AGED by now, so every pg reader must exclude it too — rows
  // behind the horizon survive in the table between pgTrimEvents sweeps,
  // but never appear in an answer.
  const H_CUTOFF = Date.parse('2026-10-15T00:00:00.000Z')
  const AGED = makeEvent(ALPHA, 'aged', {
    name: 'Bygone Bash',
    startsAt: '2026-10-10T20:00:00.000Z',
    tags: ['choir'],
  })
  const LIVE = makeEvent(ALPHA, 'live', {
    name: 'Current Concert',
    startsAt: '2026-10-20T20:00:00.000Z',
    tags: ['choir'],
  })

  beforeAll(async () => {
    lite = new PGlite()
    db = pgliteDb(lite)
    await runMigrations(db)
    await pgUpsertEvents(db, [AGED, LIVE])
  })

  afterAll(async () => {
    await lite.close()
  })

  it('every reader serves only events within the horizon', async () => {
    const page = await pgLoadFeedPage(db, {}, {}, NOW, H_CUTOFF)
    expect(urisOf(page.events)).toEqual([LIVE.uri])
    expect(page.matched).toBe(1)
    expect(page.total).toBe(1)

    expect(await pgCountEvents(db, H_CUTOFF)).toBe(1)
    expect(urisOf(await pgLoadAllEvents(db, H_CUTOFF))).toEqual([LIVE.uri])
    const searched = await pgLoadFeedPage(
      db,
      { q: 'bygone' },
      {},
      NOW,
      H_CUTOFF,
    )
    expect(searched.events).toEqual([])
    const tagged = await pgLoadFeedPage(
      db,
      { tag: ['choir'] },
      {},
      NOW,
      H_CUTOFF,
    )
    expect(urisOf(tagged.events)).toEqual([LIVE.uri])
    expect(
      urisOf(await pgFacetCandidateEvents(db, '', 10, NOW, H_CUTOFF)),
    ).toEqual([LIVE.uri])

    const venue = await pgLoadVenueEventsPage(db, ALPHA, {}, NOW, H_CUTOFF)
    expect(urisOf(venue.events)).toEqual([LIVE.uri])
    expect(venue.matched).toBe(1)

    expect(await pgLoadEventByUris(db, [AGED.uri], H_CUTOFF)).toBeNull()
    expect(await pgLoadEventsByUris(db, [AGED.uri], H_CUTOFF)).toEqual([])
    expect(await pgLoadEventIdentityByUris(db, [AGED.uri], H_CUTOFF)).toEqual(
      [],
    )

    const byDid = await pgLoadEventUrisByDids(db, [ALPHA], H_CUTOFF)
    expect(byDid.get(ALPHA)).toEqual([LIVE.uri])
    // BETA published nothing; ALPHA's only in-horizon event keeps it in.
    expect(await pgDidsWithEvents(db, [ALPHA, BETA], H_CUTOFF)).toEqual(
      new Set([ALPHA]),
    )
  })

  it('an undated event ages out on its createdAt, a live multi-day event stays on its endsAt', async () => {
    // orderScore semantics, not feed-coalesce: undated-but-old is out,
    // started-before-cutoff-but-still-running stays in.
    const undatedOld = makeEvent(BETA, 'undated-old', {
      name: 'Doors Forever',
      createdAt: '2026-10-01T00:00:00.000Z',
    })
    const running = makeEvent(BETA, 'running', {
      name: 'Festival Fortnight',
      startsAt: '2026-10-10T12:00:00.000Z',
      endsAt: '2026-10-25T12:00:00.000Z',
    })
    await pgUpsertEvents(db, [undatedOld, running])
    const all = await pgLoadAllEvents(db, H_CUTOFF)
    expect(urisOf(all)).toContain(running.uri)
    expect(urisOf(all)).not.toContain(undatedOld.uri)
  })
})

describe('facet browse slice on the orderScore clock', () => {
  let lite: PGlite
  let db: DbClient

  beforeAll(async () => {
    lite = new PGlite()
    db = pgliteDb(lite)
    await runMigrations(db)
  })

  afterAll(async () => {
    await lite.close()
  })

  it('buckets by the latest of ends/starts, else createdAt — not the feed coalesce', async () => {
    // A live multi-day event: started before NOW, still running. The by-start
    // zset scores it by endsAt (orderScore), so it is *upcoming*; the feed's
    // starts_at coalesce would call it past.
    const live = makeEvent(ALPHA, 'live-multiday', {
      name: 'Festival Weekend',
      startsAt: '2026-10-25T12:00:00.000Z',
      endsAt: '2026-11-10T12:00:00.000Z',
    })
    // Undated: scored by createdAt (2026-10-01, past). The feed coalesce
    // would sort it with the upcoming/undated bucket instead.
    const undatedOld = makeEvent(BETA, 'undated-old', { name: 'Open Doors' })
    await pgUpsertEvents(db, [live, undatedOld])

    const slice = await pgFacetCandidateEvents(db, '', 10, NOW, CUTOFF)
    expect(urisOf(slice)).toEqual([live.uri, undatedOld.uri])
    // The cap serves upcoming first: with room for one, the past undated
    // event is not topped up.
    expect(
      urisOf(await pgFacetCandidateEvents(db, '', 1, NOW, CUTOFF)),
    ).toEqual([live.uri])
  })
})

describe('recovered-cid fill', () => {
  let lite: PGlite
  let db: DbClient

  beforeAll(async () => {
    lite = new PGlite()
    db = pgliteDb(lite)
    await runMigrations(db)
  })

  afterAll(async () => {
    await lite.close()
  })

  it('the inline cid wins; the recovered column only fills its absence', async () => {
    const inline = makeEvent(ALPHA, 'cid-inline', { cid: 'bafyinline' })
    const bare = makeEvent(ALPHA, 'cid-bare')
    await pgUpsertEvents(db, [inline, bare])
    await pgSetEventCid(db, inline.uri, 'bafyrecovered1')
    await pgSetEventCid(db, bare.uri, 'bafyrecovered2')
    expect((await pgLoadEventByUris(db, [inline.uri], CUTOFF))?.cid).toBe(
      'bafyinline',
    )
    expect((await pgLoadEventByUris(db, [bare.uri], CUTOFF))?.cid).toBe(
      'bafyrecovered2',
    )
  })
})

describe('pgLoadCardEventsByDids', () => {
  let lite: PGlite
  let db: DbClient

  const at = (rkey: string, startsAt?: string, did = ALPHA) =>
    makeEvent(did, rkey, {
      createdAt: '2026-10-15T00:00:00.000Z',
      description: 'prose',
      ...(startsAt ? { startsAt } : {}),
    })

  beforeAll(async () => {
    lite = new PGlite()
    db = pgliteDb(lite)
    await runMigrations(db)
    await pgUpsertEvents(db, [
      at('past', '2026-10-20T00:00:00.000Z'),
      at('undated'),
      at('soon', '2026-11-02T00:00:00.000Z'),
      at('later', '2026-11-09T00:00:00.000Z'),
      at('other', '2026-11-03T00:00:00.000Z', BETA),
    ])
    await pgUpsertExtras(
      db,
      { did: ALPHA, rkey: 'soon' },
      { artists: [{ name: 'Barbieri', order: 0 }] },
    )
  })

  afterAll(async () => {
    await lite.close()
  })

  const rkeys = async (dids: string[], cap: number) =>
    (await pgLoadCardEventsByDids(db, dids, cap, NOW, CUTOFF))
      .map((e) => e.rkey)
      .sort()

  it('keeps upcoming events and drops the rest past the cap, per repo', async () => {
    expect(await rkeys([ALPHA, BETA], 2)).toEqual(['later', 'other', 'soon'])
  })

  it('reaches past events only once the upcoming ones fit', async () => {
    expect(await rkeys([ALPHA], 10)).toEqual([
      'later',
      'past',
      'soon',
      'undated',
    ])
  })

  it('overlays the sidecar and leaves the prose in the database', async () => {
    const events = await pgLoadCardEventsByDids(db, [ALPHA], 1, NOW, CUTOFF)
    expect(events[0].rkey).toBe('soon')
    expect(events[0].artists?.map((a) => a.name)).toEqual(['Barbieri'])
    expect(events[0]).not.toHaveProperty('description')
  })

  it('answers no repos with no rows', async () => {
    expect(await rkeys([], 10)).toEqual([])
  })

  it('applies the started-at floor and keeps undated events above it', async () => {
    // The upcoming half's floor (VEN-1103): 'past' started before it and drops;
    // 'undated' coalesces to 'infinity' and stays.
    const events = await pgLoadCardEventsByDids(db, [ALPHA], 10, NOW, CUTOFF, {
      sinceMs: Date.parse('2026-10-25T00:00:00.000Z'),
    })
    expect(events.map((e) => e.rkey).sort()).toEqual([
      'later',
      'soon',
      'undated',
    ])
  })

  it('applies the same floor to the uri read, for the saved candidates', async () => {
    // The landing feed's bookmark leg (VEN-1103): past bookmarks belong to the
    // Earlier walk, so the hydration read takes the same floor.
    const uris = ['past', 'undated', 'soon'].map((rkey) => uriOf(ALPHA, rkey))
    const events = await pgLoadCardEventsByUris(db, uris, CUTOFF, {
      sinceMs: Date.parse('2026-10-25T00:00:00.000Z'),
    })
    expect(events.map((e) => e.rkey).sort()).toEqual(['soon', 'undated'])
  })
})

describe('pgLoadEarlierCardEventsInScope', () => {
  let lite: PGlite
  let db: DbClient

  const at = (
    did: string,
    rkey: string,
    startsAt?: string,
    extra: Partial<VenueEvent> = {},
  ) =>
    makeEvent(did, rkey, {
      createdAt: '2026-10-15T00:00:00.000Z',
      ...(startsAt ? { startsAt } : {}),
      ...extra,
    })

  // The scope's past, in expected order under NOW (most recent first, uri
  // tiebreak descending): latest (10-30), mid (10-25), then the 10-22 tie where
  // BETA's saved uri outranks ALPHA's in byte order.
  const latest = at(ALPHA, 'latest', '2026-10-30T20:00:00.000Z')
  const mid = at(ALPHA, 'mid', '2026-10-25T20:00:00.000Z')
  const tieAlpha = at(ALPHA, 'tie', '2026-10-22T20:00:00.000Z')
  const tieSaved = at(BETA, 'tie-saved', '2026-10-22T20:00:00.000Z')
  const stranger = at(BETA, 'stranger', '2026-10-28T20:00:00.000Z')
  const upcoming = at(ALPHA, 'upcoming', '2026-11-03T20:00:00.000Z')
  const undated = at(ALPHA, 'undated')
  const aged = at(ALPHA, 'aged', '2026-08-20T20:00:00.000Z', {
    createdAt: '2026-08-01T00:00:00.000Z',
  })

  beforeAll(async () => {
    lite = new PGlite()
    db = pgliteDb(lite)
    await runMigrations(db)
    await pgUpsertEvents(db, [
      latest,
      mid,
      tieAlpha,
      tieSaved,
      stranger,
      upcoming,
      undated,
      aged,
    ])
  })

  afterAll(async () => {
    await lite.close()
  })

  const scope = { dids: [ALPHA], uris: [tieSaved.uri] }
  const page = (opts: { cursor?: string | null; limit?: number }, now = NOW) =>
    pgLoadEarlierCardEventsInScope(db, scope, opts, now, CUTOFF)

  it('serves the scope’s past most recent first — nothing upcoming, undated, out of scope, or beyond the horizon', async () => {
    const { events, nextCursor } = await page({ limit: 10 })
    expect(events.map((e) => e.rkey)).toEqual([
      'latest',
      'mid',
      'tie-saved',
      'tie',
    ])
    expect(nextCursor).toBeNull()
  })

  it('pages with a keyset cursor, without overlap or skip', async () => {
    const first = await page({ limit: 2 })
    expect(first.events.map((e) => e.rkey)).toEqual(['latest', 'mid'])
    expect(first.nextCursor).not.toBeNull()
    const second = await page({ cursor: first.nextCursor, limit: 2 })
    expect(second.events.map((e) => e.rkey)).toEqual(['tie-saved', 'tie'])
    expect(second.nextCursor).toBeNull()
  })

  it('compares against the pinned clock, not the wall clock', async () => {
    const { events } = await page(
      { limit: 10 },
      Date.parse('2026-10-24T00:00:00.000Z'),
    )
    expect(events.map((e) => e.rkey)).toEqual(['tie-saved', 'tie'])
  })

  it('reads the listed events when the viewer follows nobody', async () => {
    const { events } = await pgLoadEarlierCardEventsInScope(
      db,
      { dids: [], uris: [tieSaved.uri] },
      { limit: 10 },
      NOW,
      CUTOFF,
    )
    expect(events.map((e) => e.rkey)).toEqual(['tie-saved'])
  })

  it('reads nothing for an empty scope', async () => {
    const { events, nextCursor } = await pgLoadEarlierCardEventsInScope(
      db,
      { dids: [], uris: [] },
      { limit: 10 },
      NOW,
      CUTOFF,
    )
    expect(events).toEqual([])
    expect(nextCursor).toBeNull()
  })
})

// Search and filter behaviour as a user types it, over the SQL that answers it.
describe('feed filters', () => {
  let lite: PGlite
  let db: DbClient

  const BERLIN = makeEvent(ALPHA, 'berlin', {
    name: 'Noise Night',
    startsAt: '2026-11-02T00:00:00.000Z',
    locations: [
      { locality: 'Berlin', country: 'DE', name: 'Berghain' },
      { latitude: '52.52', longitude: '13.405' },
    ],
    artists: [
      { name: 'Kali Malone', order: 0 },
      { name: 'Ellen Arkbro', order: 1 },
    ],
    tags: ['drone'],
  })
  const STOCKHOLM = makeEvent(ALPHA, 'sthlm', {
    name: 'Hearing Voices',
    startsAt: '2026-11-03T00:00:00.000Z',
    description: 'A long evening of improvised zithers',
    locations: [
      {
        locality: 'Stockholm',
        country: 'SE',
        latitude: '59.315',
        longitude: '18.032',
      },
    ],
    artists: [{ name: 'Kali Malone', order: 0 }],
  })
  const STREAM = makeEvent(ALPHA, 'stream', {
    name: 'Gesamtkunstwerk Abend',
    startsAt: '2026-11-04T00:00:00.000Z',
  })
  const ALL = [BERLIN, STOCKHOLM, STREAM]

  beforeAll(async () => {
    lite = new PGlite()
    db = pgliteDb(lite)
    await runMigrations(db)
    await pgUpsertEvents(db, ALL)
    await pgUpsertExtras(
      db,
      { did: ALPHA, rkey: 'sthlm' },
      { artists: [{ name: 'Kali Malone', order: 0 }], venueName: 'FRIM' },
    )
  })

  afterAll(async () => {
    await lite.close()
  })

  const matches = async (filters: EventFilters) =>
    urisOf((await pgLoadFeedPage(db, filters, {}, NOW, CUTOFF)).events)

  it('matches query tokens as prefixes across the searchable fields', async () => {
    expect(await matches({ q: 'n' })).toEqual([BERLIN.uri])
    expect(await matches({ q: 'stockh' })).toEqual([STOCKHOLM.uri])
    expect(await matches({ q: 'arkbro' })).toEqual([BERLIN.uri])
    expect(await matches({ q: 'kali mal' })).toEqual([
      BERLIN.uri,
      STOCKHOLM.uri,
    ])
    expect(await matches({ q: 'improv' })).toEqual([STOCKHOLM.uri])
  })

  it('matches the venue name the sidecar overlays', async () => {
    expect(await matches({ q: 'fri' })).toEqual([STOCKHOLM.uri])
  })

  it('rejects infix fragments, and any missing token', async () => {
    expect(await matches({ q: 'tockholm' })).toEqual([])
    expect(await matches({ q: 'berlin techno' })).toEqual([])
  })

  it('matches a long token in full, not just its leading prefix', async () => {
    expect(await matches({ q: 'gesamtkunstwerk' })).toEqual([STREAM.uri])
    expect(await matches({ q: 'gesamtkunstwerx' })).toEqual([])
  })

  it('treats a blank query as no query', async () => {
    expect(await matches({ q: '   ' })).toEqual(urisOf(ALL))
  })

  it('ignores geo params that did not parse', async () => {
    expect(await matches(toEventFilters({ lat: 'abc', lng: '13.45' }))).toEqual(
      urisOf(ALL),
    )
  })

  it('falls back to the default radius rather than matching nothing', async () => {
    const near = { lat: 52.5, lng: 13.45 }
    expect(await matches(near)).toEqual([BERLIN.uri])
    expect(await matches({ ...near, radius: 0 })).toEqual([BERLIN.uri])
    expect(await matches({ ...near, radius: -10 })).toEqual([BERLIN.uri])
    expect(await matches({ ...near, radius: 2000 })).toEqual([
      BERLIN.uri,
      STOCKHOLM.uri,
    ])
  })

  it('treats the equator and prime meridian as real coordinates', async () => {
    expect(await matches({ lat: 0, lng: 0 })).toEqual([])
  })
})

describe('pgLoadFollowCandidates', () => {
  let lite: PGlite
  let db: DbClient

  const STOCKHOLM = { lat: 59.33, lng: 18.07 }
  const NEARBY = 'did:plc:nearby'
  const FARAWAY = 'did:plc:faraway'
  const UNLOCATED = 'did:plc:unlocated'
  const HOMELESS = 'did:plc:homeless'
  const UNCLAIMED = 'did:plc:unclaimed'
  const LAPSED = 'did:plc:lapsed'
  const PROFILE_ONLY = 'did:plc:profileonly'

  const event = (
    did: string,
    rkey: string,
    locations: VenueEvent['locations'],
    startsAt = '2026-12-01T00:00:00.000Z',
  ) => makeEvent(did, rkey, { startsAt, locations })

  beforeAll(async () => {
    lite = new PGlite()
    db = pgliteDb(lite)
    await runMigrations(db)
    await pgUpsertEvents(db, [
      // Two places: distance and city both come from the closer one. Locality
      // sits in a sibling entry for the other event, the way publishers split it.
      event(NEARBY, 'far', [
        { locality: 'Berlin', latitude: '52.51', longitude: '13.44' },
      ]),
      event(NEARBY, 'near', [
        { name: 'Fylkingen', locality: 'Stockholm' },
        { latitude: '59.31', longitude: '18.03' },
      ]),
      event(FARAWAY, 'lisbon', [
        { locality: 'Lisbon', latitude: '38.72', longitude: '-9.14' },
      ]),
      event(UNLOCATED, 'named', [{ locality: 'Oslo' }]),
      // Coordinates no map could use must not count as a distance.
      event(UNLOCATED, 'island', [{ latitude: '0', longitude: '0' }]),
      event(UNCLAIMED, 'closest', [
        { locality: 'Stockholm', latitude: '59.33', longitude: '18.07' },
      ]),
      // Beyond the serving horizon: as good as deleted.
      event(
        LAPSED,
        'old',
        [{ locality: 'Stockholm', latitude: '59.33', longitude: '18.07' }],
        '2020-01-01T00:00:00.000Z',
      ),
    ])
    for (const did of [NEARBY, FARAWAY, UNLOCATED, HOMELESS, LAPSED]) {
      await pgUpsertExtras(db, { did, rkey: 'one' }, { artists: [] })
    }
    // Several sidecars on one account must still be one row.
    await pgUpsertExtras(db, { did: NEARBY, rkey: 'two' }, { artists: [] })
    await pgSetVenuePresence(db, PROFILE_ONLY, '{"name":"Profile"}')
  })

  afterAll(async () => {
    await lite.close()
  })

  const load = (near: { lat: number; lng: number } | null, limit = 50) =>
    pgLoadFollowCandidates(db, near, limit, CUTOFF)

  it('offers only accounts that hold a venue sidecar', async () => {
    const dids = (await load(STOCKHOLM)).map((row) => row.did)
    expect(dids).not.toContain(UNCLAIMED)
    expect(dids).not.toContain(PROFILE_ONLY)
    expect(dids).toContain(HOMELESS)
  })

  it('gives an account one row however many sidecars it holds', async () => {
    for (const near of [STOCKHOLM, null]) {
      const rows = await load(near)
      expect(rows.filter((row) => row.did === NEARBY)).toHaveLength(1)
    }
  })

  it('ranks by the closest located event, venues with none last', async () => {
    const rows = await load(STOCKHOLM)
    expect(rows.slice(0, 2).map((row) => row.did)).toEqual([NEARBY, FARAWAY])
    expect(rows.slice(2).map((row) => row.km)).toEqual([null, null, null])
    expect(rows[0].km).toBeLessThan(10)
    expect(rows[1].km).toBeGreaterThan(2000)
  })

  it('takes the city from the same event as the distance', async () => {
    const rows = await load(STOCKHOLM)
    expect(rows.find((row) => row.did === NEARBY)?.city).toBe('Stockholm')
    expect(rows.find((row) => row.did === FARAWAY)?.city).toBe('Lisbon')
  })

  it('leaves out events past the serving horizon', async () => {
    const rows = await load(STOCKHOLM)
    expect(rows.find((row) => row.did === LAPSED)).toMatchObject({
      km: null,
      city: null,
    })
  })

  it('still names a city with no point to measure from', async () => {
    const rows = await load(null)
    expect(rows.every((row) => row.km === null)).toBe(true)
    expect(rows.find((row) => row.did === UNLOCATED)?.city).toBe('Oslo')
    expect(rows.find((row) => row.did === HOMELESS)?.city).toBeNull()
  })

  it('honours the limit', async () => {
    const rows = await load(STOCKHOLM, 1)
    expect(rows.map((row) => row.did)).toEqual([NEARBY])
  })
})

describe('pgLoadTagsInScope', () => {
  let lite: PGlite
  let db: DbClient

  const tagged = (did: string, rkey: string, tags: string[]) =>
    makeEvent(did, rkey, {
      createdAt: '2026-10-15T00:00:00.000Z',
      startsAt: '2026-11-05T00:00:00.000Z',
      tags,
    })
  const saved = tagged(BETA, 'saved', ['drone'])

  beforeAll(async () => {
    lite = new PGlite()
    db = pgliteDb(lite)
    await runMigrations(db)
    await pgUpsertEvents(db, [
      tagged(ALPHA, 'one', ['jazz', 'noise']),
      tagged(ALPHA, 'two', ['jazz', 'ambient']),
      saved,
      tagged(BETA, 'stranger', ['opera', 'opera']),
    ])
  })

  afterAll(async () => {
    await lite.close()
  })

  it('ranks the scope’s tags by count, ties by name, and nothing else', async () => {
    expect(
      await pgLoadTagsInScope(
        db,
        { dids: [ALPHA], uris: [saved.uri] },
        10,
        CUTOFF,
      ),
    ).toEqual(['jazz', 'ambient', 'drone', 'noise'])
  })

  it('caps the list, and reads nothing for an empty scope', async () => {
    expect(
      await pgLoadTagsInScope(db, { dids: [ALPHA], uris: [] }, 1, CUTOFF),
    ).toEqual(['jazz'])
    expect(
      await pgLoadTagsInScope(db, { dids: [], uris: [] }, 10, CUTOFF),
    ).toEqual([])
  })
})

describe('pgLoadCardEventsInScope', () => {
  let lite: PGlite
  let db: DbClient

  const at = (
    did: string,
    rkey: string,
    startsAt: string,
    extra: Partial<VenueEvent> = {},
  ) =>
    makeEvent(did, rkey, {
      createdAt: '2026-10-15T00:00:00.000Z',
      startsAt,
      ...extra,
    })

  const followedJazz = at(ALPHA, 'jazz', '2026-11-05T00:00:00.000Z', {
    name: 'Late Jazz',
    tags: ['Jazz'],
  })
  const followedNoise = at(ALPHA, 'noise', '2026-11-02T00:00:00.000Z', {
    name: 'Noise Night',
    tags: ['noise'],
  })
  const savedJazz = at(BETA, 'saved', '2026-11-03T00:00:00.000Z', {
    name: 'Saved Jazz',
    tags: ['jazz'],
  })
  const strangerJazz = at(BETA, 'stranger', '2026-11-04T00:00:00.000Z', {
    name: 'Stranger Jazz',
    tags: ['jazz'],
  })

  beforeAll(async () => {
    lite = new PGlite()
    db = pgliteDb(lite)
    await runMigrations(db)
    await pgUpsertEvents(db, [
      followedJazz,
      followedNoise,
      savedJazz,
      strangerJazz,
    ])
  })

  afterAll(async () => {
    await lite.close()
  })

  const scope = { dids: [ALPHA], uris: [savedJazz.uri] }
  const rkeys = async (
    filters: EventFilters,
    limit = 10,
    within: { dids: string[]; uris: string[] } = scope,
  ) =>
    (
      await pgLoadCardEventsInScope(db, filters, within, limit, NOW, CUTOFF)
    ).map((e) => e.rkey)

  it('matches a tag only among followed repos and listed events', async () => {
    expect(await rkeys(toEventFilters({ tag: 'jazz' }))).toEqual([
      'saved',
      'jazz',
    ])
  })

  it('answers free text within the scope too', async () => {
    expect(await rkeys(toEventFilters({ q: 'noise' }))).toEqual(['noise'])
    expect(await rkeys(toEventFilters({ q: 'stranger' }))).toEqual([])
  })

  it('caps the matches as a whole, soonest first', async () => {
    expect(await rkeys(toEventFilters({ tag: 'jazz' }), 1)).toEqual(['saved'])
  })

  it('reads nothing for an empty scope', async () => {
    expect(await rkeys({}, 10, { dids: [], uris: [] })).toEqual([])
  })

  it('reads the listed events when the viewer follows nobody', async () => {
    expect(
      await rkeys(toEventFilters({ tag: 'jazz' }), 10, {
        dids: [],
        uris: [savedJazz.uri],
      }),
    ).toEqual(['saved'])
  })
})

describe('event publisher list (VEN-1086)', () => {
  let lite: PGlite
  let db: DbClient

  beforeAll(async () => {
    lite = new PGlite()
    db = pgliteDb(lite)
    await runMigrations(db)
  })

  afterAll(async () => {
    await lite.close()
  })

  it('caps the list by event count, not by alphabet', async () => {
    // A did-ordered cut would withhold friend events from whoever sorts last,
    // forever; this drops whoever has least on.
    const busy = Array.from({ length: 3 }, (_, i) =>
      makeEvent('did:plc:zzz-busy', `busy-${i}`, {
        name: `Busy ${i}`,
        startsAt: '2026-11-20T20:00:00.000Z',
      }),
    )
    const quiet = makeEvent('did:plc:aaa-quiet', 'quiet', {
      name: 'One Night Only',
      startsAt: '2026-11-21T20:00:00.000Z',
    })
    await pgUpsertEvents(db, [...busy, quiet])
    expect(await pgEventPublisherDids(db, CUTOFF, 10, NOW)).toEqual([
      'did:plc:zzz-busy',
      'did:plc:aaa-quiet',
    ])
    expect(await pgEventPublisherDids(db, CUTOFF, 1, NOW)).toEqual([
      'did:plc:zzz-busy',
    ])
  })

  it('ranks a repo with shows coming up above one with only past events', async () => {
    // A count over the whole horizon would rank a month of finished events
    // above the repo that actually has something on — and past the cap that
    // ordering is what decides who can contribute a friend card at all.
    const dormant = Array.from({ length: 5 }, (_, i) =>
      makeEvent('did:plc:dormant', `done-${i}`, {
        name: `Done ${i}`,
        startsAt: '2026-10-05T20:00:00.000Z',
      }),
    )
    await pgUpsertEvents(db, [
      ...dormant,
      makeEvent('did:plc:active', 'soon', {
        name: 'Next Week',
        startsAt: '2026-11-08T20:00:00.000Z',
      }),
    ])
    const ranked = await pgEventPublisherDids(db, CUTOFF, 100, NOW)
    expect(ranked.indexOf('did:plc:active')).toBeLessThan(
      ranked.indexOf('did:plc:dormant'),
    )
  })

  it('names only publishers inside the serving horizon', async () => {
    // A repo whose only event has aged out would be a wasted slot in the batch.
    const H_CUTOFF = Date.parse('2026-11-01T00:00:00.000Z')
    await pgUpsertEvents(db, [
      makeEvent('did:plc:bygone', 'bygone', {
        name: 'Last Year',
        startsAt: '2026-10-01T20:00:00.000Z',
      }),
    ])
    const dids = await pgEventPublisherDids(db, H_CUTOFF, 10, NOW)
    expect(dids).not.toContain('did:plc:bygone')
    expect(dids).toContain('did:plc:zzz-busy')
  })

  it('is empty on an empty store, so the follow check is never asked about nobody', async () => {
    const empty = new PGlite()
    try {
      const emptyDb = pgliteDb(empty)
      await runMigrations(emptyDb)
      expect(await pgEventPublisherDids(emptyDb, CUTOFF, 10, NOW)).toEqual([])
    } finally {
      await empty.close()
    }
  })
})
