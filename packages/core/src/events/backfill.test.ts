import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  backfillDueRepos,
  backfillRepo,
  backfillRepos,
  listAllRecords,
  paginateXrpc,
  registerSeedDids,
  resolveDid,
  resolvePds,
  selectReposToSync,
  staleEventUris,
} from './backfill.ts'
import type { FetchLike, ReconcileBudget } from './backfill.ts'
import type { RepoState } from './store.ts'
import { usePgStore } from '../test/store-fixture.ts'
import { STORE_GENERATION } from '../db/migrations.ts'
import {
  addKnownRepo,
  getKnownRepos,
  getRepoState,
  getRepoSyncTimes,
  getVenuePresence,
  loadAllEvents,
  markRepoSynced,
  setRepoState,
  setVenuePresence,
  upsertExtras,
} from './store.ts'
import {
  VENUE_PROFILE_COLLECTION,
  VENUE_PROFILE_RKEY,
} from '../venues/types.ts'

const DID = 'did:plc:venue123'
const PDS = 'https://pds.example.com'
const PLC = 'https://plc.test'
const APPVIEW = 'https://appview.test'

function jsonRes(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body }
}

// Build a fetch that serves PLC, handle resolution, and paginated listRecords.
function makeFetch(config: {
  handleDid?: Record<string, string>
  pdsByDid?: Record<string, string>
  records?: Record<
    string,
    Array<{ rkey: string; value: Record<string, unknown> }>
  >
  // did -> current repo rev served by com.atproto.sync.getLatestCommit on
  // that did's real PDS (any other host 404s, like a retired endpoint would).
  revByDid?: Record<string, string>
  // collection -> pages of records (for pagination tests)
  pages?: Record<
    string,
    Array<{
      cursor?: string
      records: Array<{ rkey: string; value: Record<string, unknown> }>
    }>
  >
}): { fetchFn: FetchLike; calls: string[] } {
  const calls: string[] = []
  const fetchFn: FetchLike = async (url) => {
    calls.push(url)
    if (url.includes('com.atproto.identity.resolveHandle')) {
      const handle = new URL(url).searchParams.get('handle') ?? ''
      const did = config.handleDid?.[handle]
      return did ? jsonRes({ did }) : jsonRes({}, false, 400)
    }
    if (url.startsWith(PLC)) {
      const did = url.slice(PLC.length + 1)
      const pds = config.pdsByDid?.[did]
      if (!pds) return jsonRes({}, false, 404)
      return jsonRes({
        service: [
          {
            id: '#atproto_pds',
            type: 'AtprotoPersonalDataServer',
            serviceEndpoint: pds,
          },
        ],
      })
    }
    if (url.includes('com.atproto.repo.listRecords')) {
      const u = new URL(url)
      const collection = u.searchParams.get('collection') ?? ''
      const cursor = u.searchParams.get('cursor') ?? undefined
      const did = u.searchParams.get('repo') ?? DID
      if (config.pages?.[collection]) {
        const pages = config.pages[collection]
        const idx = cursor ? Number(cursor) : 0
        const page = pages[idx] ?? { records: [] }
        return jsonRes({
          records: page.records.map((r) => ({
            uri: `at://${did}/${collection}/${r.rkey}`,
            cid: `cid-${r.rkey}`,
            value: r.value,
          })),
          cursor: page.cursor,
        })
      }
      // single-page mode
      if (cursor) return jsonRes({ records: [] })
      const recs = config.records?.[collection] ?? []
      return jsonRes({
        records: recs.map((r) => ({
          uri: `at://${did}/${collection}/${r.rkey}`,
          cid: `cid-${r.rkey}`,
          value: r.value,
        })),
      })
    }
    if (url.includes('com.atproto.sync.getLatestCommit')) {
      const u = new URL(url)
      const did = u.searchParams.get('did') ?? ''
      const rev = config.revByDid?.[did]
      const pds = config.pdsByDid?.[did]
      if (rev && pds && url.startsWith(pds)) {
        return jsonRes({ cid: 'commit-cid', rev })
      }
      // How a reference PDS answers for a repo it does not hold (a retired
      // endpoint after a migration). A host that simply doesn't route the
      // method answers a bare 404 — see the dedicated test.
      return jsonRes({ error: 'RepoNotFound' }, false, 400)
    }
    if (url.includes('com.atproto.repo.getRecord')) {
      const u = new URL(url)
      const collection = u.searchParams.get('collection') ?? ''
      const rkey = u.searchParams.get('rkey') ?? ''
      const did = u.searchParams.get('repo') ?? DID
      const rec = config.records?.[collection]?.find((r) => r.rkey === rkey)
      if (rec) {
        return jsonRes({
          uri: `at://${did}/${collection}/${rkey}`,
          cid: `cid-${rkey}`,
          value: rec.value,
        })
      }
      // The RecordNotFound shape a reference PDS returns for a missing record.
      return jsonRes(
        { error: 'RecordNotFound', message: 'Could not locate record' },
        false,
        400,
      )
    }
    return jsonRes({}, false, 404)
  }
  return { fetchFn, calls }
}

// Every assertion below reads the store back, so the suite needs the real
// one. The horizon is widened past every fixture date rather than pinned:
// this suite is about the walk, and the tests that *do* exercise retention
// hand backfillRepo an explicit cutoffMs, which is the gate they mean.
usePgStore({ maxAgeDays: 36_500 })

describe('resolveDid', () => {
  it('passes a DID through unchanged without a network call', async () => {
    const { fetchFn, calls } = makeFetch({})
    expect(await resolveDid('did:plc:abc', fetchFn, APPVIEW)).toBe(
      'did:plc:abc',
    )
    expect(calls).toHaveLength(0)
  })

  it('resolves a handle via the appview', async () => {
    const { fetchFn } = makeFetch({ handleDid: { 'venue.example': DID } })
    expect(await resolveDid('venue.example', fetchFn, APPVIEW)).toBe(DID)
  })

  it('returns null when a handle cannot be resolved', async () => {
    const { fetchFn } = makeFetch({})
    expect(await resolveDid('missing.example', fetchFn, APPVIEW)).toBeNull()
  })
})

describe('resolvePds', () => {
  it('reads the atproto_pds endpoint from the PLC document', async () => {
    const { fetchFn } = makeFetch({ pdsByDid: { [DID]: PDS } })
    expect(await resolvePds(DID, fetchFn, PLC)).toBe(PDS)
  })

  it('derives the well-known URL for did:web', async () => {
    const calls: string[] = []
    const fetchFn: FetchLike = async (url) => {
      calls.push(url)
      return jsonRes({
        service: [{ id: '#atproto_pds', serviceEndpoint: 'https://w.example' }],
      })
    }
    const pds = await resolvePds('did:web:host.example', fetchFn, PLC)
    expect(pds).toBe('https://w.example')
    expect(calls[0]).toBe('https://host.example/.well-known/did.json')
  })

  it('resolves path-form did:web to <path>/did.json, not .well-known', async () => {
    const calls: string[] = []
    const fetchFn: FetchLike = async (url) => {
      calls.push(url)
      return jsonRes({
        service: [{ id: '#atproto_pds', serviceEndpoint: 'https://w.example' }],
      })
    }
    await resolvePds('did:web:host.example:venues:berlin', fetchFn, PLC)
    expect(calls[0]).toBe('https://host.example/venues/berlin/did.json')
  })
})

describe('listAllRecords', () => {
  it('follows the cursor across pages until it is absent', async () => {
    const { fetchFn } = makeFetch({
      pages: {
        'community.lexicon.calendar.event': [
          {
            cursor: '1',
            records: [
              {
                rkey: 'a',
                value: { name: 'A', createdAt: '2026-01-01T00:00:00Z' },
              },
            ],
          },
          {
            records: [
              {
                rkey: 'b',
                value: { name: 'B', createdAt: '2026-01-02T00:00:00Z' },
              },
            ],
          },
        ],
      },
    })
    const { records, failed } = await listAllRecords(
      PDS,
      DID,
      'community.lexicon.calendar.event',
      fetchFn,
    )
    expect(records.map((r) => r.uri.split('/').pop())).toEqual(['a', 'b'])
    expect(failed).toBe(false)
  })

  it('flags an HTTP failure so the repo is not treated as fully synced', async () => {
    const fetchFn: FetchLike = async () => jsonRes({}, false, 500)
    const { records, failed } = await listAllRecords(
      PDS,
      DID,
      'community.lexicon.calendar.event',
      fetchFn,
    )
    expect(records).toEqual([])
    expect(failed).toBe(true)
  })

  it('passes the empty-page verdict through to the caller', async () => {
    const pages = {
      'community.lexicon.calendar.event': [
        {
          cursor: '1',
          records: [
            {
              rkey: 'a',
              value: { name: 'A', createdAt: '2026-01-01T00:00:00Z' },
            },
          ],
        },
        { cursor: '2', records: [] },
      ],
    }
    const lenient = await listAllRecords(
      PDS,
      DID,
      'community.lexicon.calendar.event',
      makeFetch({ pages }).fetchFn,
    )
    expect(lenient.records).toHaveLength(1)
    expect(lenient.failed).toBe(false)

    const strict = await listAllRecords(
      PDS,
      DID,
      'community.lexicon.calendar.event',
      makeFetch({ pages }).fetchFn,
      { emptyPageIsPartial: true },
    )
    expect(strict.records).toHaveLength(1)
    expect(strict.failed).toBe(true)
  })

  it('flags a maxPages truncation as failed so the tail is not silently lost', async () => {
    const { fetchFn } = makeFetch({
      pages: {
        'community.lexicon.calendar.event': [
          {
            cursor: '1',
            records: [
              {
                rkey: 'a',
                value: { name: 'A', createdAt: '2026-01-01T00:00:00Z' },
              },
            ],
          },
          {
            cursor: '2',
            records: [
              {
                rkey: 'b',
                value: { name: 'B', createdAt: '2026-01-02T00:00:00Z' },
              },
            ],
          },
          {
            records: [
              {
                rkey: 'c',
                value: { name: 'C', createdAt: '2026-01-03T00:00:00Z' },
              },
            ],
          },
        ],
      },
    })
    const { records, failed } = await listAllRecords(
      PDS,
      DID,
      'community.lexicon.calendar.event',
      fetchFn,
      // cap below the 3 available pages: the walk ends with a live cursor
      { maxPages: 2 },
    )
    expect(records).toHaveLength(2)
    expect(failed).toBe(true)
  })
})

describe('backfillRepo', () => {
  it('stores calendar events and joins the artist sidecar', async () => {
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      records: {
        'community.lexicon.calendar.event': [
          {
            rkey: 'evt1',
            value: {
              name: 'Electronic Sound #3',
              createdAt: '2026-08-03T13:23:14Z',
              startsAt: '2026-08-10T18:00:00Z',
              locations: [
                {
                  $type: 'community.lexicon.location.geo',
                  latitude: '59.3',
                  longitude: '18.0',
                  name: 'Höjden',
                },
              ],
            },
          },
        ],
        'com.venuecms.event.extras': [
          {
            rkey: 'evt1',
            value: {
              event: `at://${DID}/community.lexicon.calendar.event/evt1`,
              artists: [
                { name: 'Ellen Phan', order: 0 },
                { name: 'eurodyke', order: 1 },
              ],
            },
          },
        ],
      },
    })

    const res = await backfillRepo(DID, {
      fetchFn,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
      eventCollections: ['community.lexicon.calendar.event'],
      // Pin the horizon so the fixture dates stay inside it.
      cutoffMs: Date.parse('2026-07-01T00:00:00Z'),
    })

    expect(res).toMatchObject({
      did: DID,
      events: 1,
      extras: 1,
      complete: true,
    })
    expect(res.error).toBeUndefined()

    const stored = await loadAllEvents()
    expect(stored).toHaveLength(1)
    expect(stored[0].name).toBe('Electronic Sound #3')
    expect(stored[0].artists?.map((a) => a.name)).toEqual([
      'Ellen Phan',
      'eurodyke',
    ])
    expect(stored[0].locations[0].latitude).toBe('59.3')
  })

  it('skips events older than the ingest horizon but keeps recent and future ones', async () => {
    const cutoffMs = Date.parse('2026-08-04T12:00:00Z')
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      records: {
        'community.lexicon.calendar.event': [
          {
            rkey: 'ancient',
            value: {
              name: 'Last Year Fest',
              createdAt: '2025-05-01T00:00:00Z',
              startsAt: '2025-06-01T18:00:00Z',
            },
          },
          {
            rkey: 'recent',
            value: {
              name: 'Last Month Show',
              createdAt: '2026-09-01T00:00:00Z',
              startsAt: '2026-09-10T18:00:00Z',
            },
          },
          {
            rkey: 'future',
            value: {
              name: 'Next Month Show',
              // Published long ago for a future date — must not be dropped.
              createdAt: '2025-01-01T00:00:00Z',
              startsAt: '2026-11-20T18:00:00Z',
            },
          },
        ],
        'com.venuecms.event.extras': [
          // Sidecar for a skipped event: must not become an orphan key.
          { rkey: 'ancient', value: { artists: [{ name: 'Old Act' }] } },
          { rkey: 'recent', value: { artists: [{ name: 'Fresh Act' }] } },
        ],
      },
    })

    const res = await backfillRepo(DID, {
      fetchFn,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
      eventCollections: ['community.lexicon.calendar.event'],
      cutoffMs,
    })

    expect(res).toMatchObject({
      events: 2,
      skipped: 1,
      extras: 1,
      complete: true,
    })
    const stored = await loadAllEvents()
    expect(stored.map((e) => e.name).sort()).toEqual([
      'Last Month Show',
      'Next Month Show',
    ])
    const fresh = stored.find((e) => e.name === 'Last Month Show')
    expect(fresh?.artists?.map((a) => a.name)).toEqual(['Fresh Act'])
  })

  it('reports an error and stores nothing when the DID cannot resolve a PDS', async () => {
    const { fetchFn } = makeFetch({})
    const res = await backfillRepo(DID, {
      fetchFn,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
    })
    expect(res.error).toBe('unresolved-pds')
    expect(res.complete).toBe(false)
    expect(res.events).toBe(0)
    expect(await loadAllEvents()).toHaveLength(0)
  })
})

describe('backfillRepo presence heal (VEN-843)', () => {
  const baseDeps = {
    plcDirectoryUrl: PLC,
    appViewUrl: APPVIEW,
    eventCollections: ['community.lexicon.calendar.event'],
    cutoffMs: 0,
  }

  it('mirrors a presence record the firehose never carried', async () => {
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      records: {
        [VENUE_PROFILE_COLLECTION]: [
          {
            rkey: VENUE_PROFILE_RKEY,
            value: {
              $type: VENUE_PROFILE_COLLECTION,
              name: 'Höjden',
              url: 'https://hojden.example',
              createdAt: '2026-09-01T00:00:00Z',
            },
          },
        ],
      },
    })
    const res = await backfillRepo(DID, { ...baseDeps, fetchFn })
    expect(res.presence).toBe('synced')
    expect(res.complete).toBe(true)
    // The mirror holds the raw record JSON, exactly like the jetstream path.
    const raw = await getVenuePresence(DID)
    expect(raw).not.toBeNull()
    expect(JSON.parse(raw as string).name).toBe('Höjden')
  })

  it('leaves an existing mirror alone when the walk finds no record — deletes are the firehose’s job', async () => {
    await setVenuePresence(DID, JSON.stringify({ name: 'Claimed Venue' }))
    const { fetchFn } = makeFetch({ pdsByDid: { [DID]: PDS } })
    const res = await backfillRepo(DID, { ...baseDeps, fetchFn })
    expect(res.presence).toBe('absent')
    expect(res.complete).toBe(true)
    // Upsert-only: a lagging PDS or a sweep racing a fresh claim must never
    // be able to erase a live claim.
    const raw = await getVenuePresence(DID)
    expect(JSON.parse(raw as string).name).toBe('Claimed Venue')
  })

  it('a failed presence read keeps the mirror and does not poison the sync stamp', async () => {
    await setVenuePresence(DID, JSON.stringify({ name: 'Kept Venue' }))
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      records: {
        'community.lexicon.calendar.event': [
          {
            rkey: 'evt1',
            value: { name: 'Show', createdAt: '2026-08-01T00:00:00Z' },
          },
        ],
      },
    })
    const failing: FetchLike = async (url) =>
      url.includes(VENUE_PROFILE_COLLECTION)
        ? jsonRes({}, false, 500)
        : fetchFn(url)
    const res = await backfillRepo(DID, { ...baseDeps, fetchFn: failing })
    expect(res.presence).toBe('failed')
    // The event walks succeeded in full; a flaky presence read must not
    // demote the repo to the failure-retry horizon.
    expect(res.complete).toBe(true)
    expect(res.events).toBe(1)
    const raw = await getVenuePresence(DID)
    expect(JSON.parse(raw as string).name).toBe('Kept Venue')
  })

  it('refuses to mirror an oversized third-party record', async () => {
    // Claims through this app are field-capped, but the heal reads arbitrary
    // repos; a multi-KB record must not reach the shared presence hash.
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      records: {
        [VENUE_PROFILE_COLLECTION]: [
          {
            rkey: VENUE_PROFILE_RKEY,
            value: { name: 'Hostile', description: 'x'.repeat(20_000) },
          },
        ],
      },
    })
    const res = await backfillRepo(DID, { ...baseDeps, fetchFn })
    expect(res.presence).toBe('failed')
    expect(await getVenuePresence(DID)).toBeNull()
  })
})

describe('backfillRepos', () => {
  it('dedupes inputs and tolerates a failing repo', async () => {
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      records: {
        'community.lexicon.calendar.event': [
          {
            rkey: 'e',
            value: { name: 'Ok', createdAt: '2026-08-01T00:00:00Z' },
          },
        ],
      },
    })
    const results = await backfillRepos([DID, DID, 'did:plc:missing'], {
      fetchFn,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
      eventCollections: ['community.lexicon.calendar.event'],
      cutoffMs: Date.parse('2026-07-01T00:00:00Z'),
    })
    expect(results).toHaveLength(2) // deduped
    expect(results[0].events).toBe(1)
    expect(results[1].error).toBe('unresolved-pds')
  })

  it('preserves input order under bounded concurrency', async () => {
    const dids = [
      'did:plc:a',
      'did:plc:b',
      'did:plc:c',
      'did:plc:d',
      'did:plc:e',
    ]
    const pdsByDid = Object.fromEntries(dids.map((d) => [d, `${PDS}/${d}`]))
    const { fetchFn } = makeFetch({ pdsByDid })
    const results = await backfillRepos(dids, {
      fetchFn,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
      eventCollections: ['community.lexicon.calendar.event'],
    })
    expect(results.map((r) => r.did)).toEqual(dids)
  })
})

describe('selectReposToSync', () => {
  const now = 1_000_000_000

  it('picks never-synced repos first, stalest next, and caps the batch', () => {
    const repos = [
      'did:plc:fresh',
      'did:plc:old',
      'did:plc:new',
      'did:plc:ancient',
    ]
    const syncTimes = {
      'did:plc:fresh': now - 1_000,
      'did:plc:old': now - 50_000,
      'did:plc:ancient': now - 90_000,
    }
    const due = selectReposToSync(repos, syncTimes, now, 10_000, 2)
    expect(due).toEqual(['did:plc:new', 'did:plc:ancient'])
  })

  it('returns everything due when under the batch size', () => {
    const due = selectReposToSync(['did:plc:a'], {}, now, 10_000, 50)
    expect(due).toEqual(['did:plc:a'])
  })

  it('skips repos synced within the resync window', () => {
    const due = selectReposToSync(
      ['did:plc:a'],
      { 'did:plc:a': now - 5_000 },
      now,
      10_000,
      50,
    )
    expect(due).toEqual([])
  })
})

describe('backfillDueRepos', () => {
  it('discovered repos get backfilled and stamped; fresh ones are skipped', async () => {
    await addKnownRepo('did:plc:venue123')
    await addKnownRepo('did:plc:fresh')
    const now = 1_000_000_000
    await markRepoSynced('did:plc:fresh', now - 1_000)

    const { fetchFn, calls } = makeFetch({
      pdsByDid: { [DID]: PDS },
      records: {
        'community.lexicon.calendar.event': [
          {
            rkey: 'evt1',
            value: { name: 'Show', createdAt: '2026-08-01T00:00:00Z' },
          },
        ],
      },
    })

    const results = await backfillDueRepos({
      fetchFn,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
      eventCollections: ['community.lexicon.calendar.event'],
      nowMs: now,
      // The scheduling clock above is a fake epoch; disable the ingest
      // horizon explicitly so the 2026 fixture dates are irrelevant to it.
      cutoffMs: 0,
      resyncMs: 10_000,
    })

    expect(results.map((r) => r.repo)).toEqual([DID])
    expect(results[0].events).toBe(1)
    expect((await loadAllEvents()).length).toBe(1)
    // only the synced repo gets a fresh stamp
    const times = await getRepoSyncTimes()
    expect(times[DID]).toBe(now)
    expect(times['did:plc:fresh']).toBe(now - 1_000)
    // the fresh repo triggered no network traffic
    expect(calls.every((u) => !u.includes('did:plc:fresh'))).toBe(true)
  })

  describe('with seeds', () => {
    const now = 1_000_000_000
    const deps = {
      fetchFn: makeFetch({}).fetchFn,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
      eventCollections: ['community.lexicon.calendar.event'],
      nowMs: now,
      cutoffMs: 0,
      resyncMs: 10_000,
      failureRetryMs: 2_000,
    }

    afterEach(() => {
      vi.unstubAllEnvs()
    })

    it('a recently synced seed keeps its stamp and takes no batch slot', async () => {
      vi.stubEnv('VENUE_SEED_DIDS', 'did:plc:seed')
      await markRepoSynced('did:plc:seed', now - 1_000)
      await addKnownRepo('did:plc:stale')
      await markRepoSynced('did:plc:stale', now - 50_000)
      const results = await backfillDueRepos({ ...deps, batchSize: 1 })
      expect(results.map((r) => r.repo)).toEqual(['did:plc:stale'])
    })

    it('a never-synced seed beats a known repo for the only slot', async () => {
      vi.stubEnv('VENUE_SEED_DIDS', 'did:plc:seed')
      await addKnownRepo('did:plc:known')
      const results = await backfillDueRepos({ ...deps, batchSize: 1 })
      expect(results.map((r) => r.repo)).toEqual(['did:plc:seed'])
    })

    it('still sweeps the seeds when the candidate read fails', async () => {
      vi.stubEnv('VENUE_SEED_DIDS', 'did:plc:seed')
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
      const results = await backfillDueRepos({
        ...deps,
        getRepoSweepCandidatesFn: () => Promise.reject(new Error('pg down')),
      })
      expect(results.map((r) => r.repo)).toEqual(['did:plc:seed'])
      expect(logged).toHaveBeenCalled()
      logged.mockRestore()
    })
  })

  it('stamps a mid-way-failed read on the retry horizon, not as fully synced', async () => {
    await addKnownRepo(DID)
    const { fetchFn } = makeFetch({ pdsByDid: { [DID]: PDS } })
    // Resolve identity/PDS normally, but fail every listRecords page.
    const failing: FetchLike = async (url) =>
      url.includes('com.atproto.repo.listRecords')
        ? { ok: false, status: 500, json: async () => ({}) }
        : fetchFn(url)
    const now = 1_000_000_000
    const results = await backfillDueRepos({
      fetchFn: failing,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
      eventCollections: ['community.lexicon.calendar.event'],
      nowMs: now,
      resyncMs: 10_000,
      failureRetryMs: 2_000,
    })
    expect(results[0].complete).toBe(false)
    expect(results[0].error).toBeUndefined()
    // Due again 2s from now (stamp is backdated by resync - retry), not 10s.
    expect(await getRepoSyncTimes()).toEqual({ [DID]: now - 8_000 })
  })

  it('stamps failed repos on the retry horizon so they stop heading the batch', async () => {
    await addKnownRepo('did:plc:unreachable')
    const { fetchFn } = makeFetch({}) // resolves nothing -> unresolved-pds
    const now = 1_000_000_000
    const results = await backfillDueRepos({
      fetchFn,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
      eventCollections: ['community.lexicon.calendar.event'],
      nowMs: now,
      resyncMs: 10_000,
      failureRetryMs: 2_000,
    })
    expect(results[0].error).toBeTruthy()
    expect(await getRepoSyncTimes()).toEqual({
      'did:plc:unreachable': now - 8_000,
    })
  })

  it('a permanently failing repo cannot starve healthy repos out of the batch', async () => {
    // Regression: unresolvable repos used to stay unstamped, sort stalest
    // forever, and fill every batch head — a batchSize-1 sweep would retry
    // the same dead repo every run and never reach the healthy one.
    await addKnownRepo('did:plc:unreachable')
    await addKnownRepo(DID)
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      records: {
        'community.lexicon.calendar.event': [
          {
            rkey: 'evt1',
            value: { name: 'Show', createdAt: '2026-08-01T00:00:00Z' },
          },
        ],
      },
    })
    const deps = {
      fetchFn,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
      eventCollections: ['community.lexicon.calendar.event'],
      resyncMs: 10_000,
      failureRetryMs: 2_000,
      batchSize: 1,
      cutoffMs: 0,
    }
    const now = 1_000_000_000
    const first = await backfillDueRepos({ ...deps, nowMs: now })
    expect(first.map((r) => r.repo)).toEqual(['did:plc:unreachable'])
    // Next sweep: the failed repo waits out its retry horizon; the healthy
    // never-synced repo takes the batch slot instead.
    const second = await backfillDueRepos({ ...deps, nowMs: now + 1_000 })
    expect(second.map((r) => r.repo)).toEqual([DID])
    expect(second[0].events).toBe(1)
  })
})

describe('backfillRepo incremental sync (VEN-835)', () => {
  const EVENT_COLLECTION = 'community.lexicon.calendar.event'
  const baseDeps = {
    plcDirectoryUrl: PLC,
    appViewUrl: APPVIEW,
    eventCollections: [EVENT_COLLECTION],
    cutoffMs: Date.parse('2026-07-01T00:00:00Z'),
  }
  const RECORDS: Record<
    string,
    Array<{ rkey: string; value: Record<string, unknown> }>
  > = {
    [EVENT_COLLECTION]: [
      {
        rkey: 'evt1',
        value: { name: 'Show', createdAt: '2026-08-01T00:00:00Z' },
      },
    ],
  }

  it('skips the walk entirely when the repo rev is unchanged', async () => {
    const { fetchFn, calls } = makeFetch({
      pdsByDid: { [DID]: PDS },
      revByDid: { [DID]: 'rev-1' },
      records: RECORDS,
    })
    const first = await backfillRepo(DID, { ...baseDeps, fetchFn })
    expect(first).toMatchObject({ events: 1, complete: true })
    expect(first.unchanged).toBeUndefined()

    const mark = calls.length
    const second = await backfillRepo(DID, { ...baseDeps, fetchFn })
    expect(second).toMatchObject({
      events: 0,
      complete: true,
      unchanged: true,
    })
    const since = calls.slice(mark)
    // Cached PDS + matching rev: one getLatestCommit probe, nothing else —
    // no PLC document, no listRecords walk, no presence read.
    expect(since).toHaveLength(1)
    expect(since[0]).toContain('com.atproto.sync.getLatestCommit')
  })

  it('re-walks a matching rev stamped by an older store generation', async () => {
    // A rev stamped before the Postgres store existed covers records that may
    // live in redis alone — the one walk that would seed them must not be
    // stood down by it (VEN-972 cutover).
    await setRepoState(DID, { pds: PDS, pdsAt: Date.now(), rev: 'rev-1' })
    const { fetchFn, calls } = makeFetch({
      pdsByDid: { [DID]: PDS },
      revByDid: { [DID]: 'rev-1' },
      records: RECORDS,
    })
    const first = await backfillRepo(DID, { ...baseDeps, fetchFn })
    expect(first).toMatchObject({ events: 1, complete: true })
    expect(first.unchanged).toBeUndefined()
    expect(calls.some((u) => u.includes('listRecords'))).toBe(true)
    // The complete walk stamps the current generation; the next sweep skips.
    expect((await getRepoState(DID)).gen).toBe(STORE_GENERATION)
    const second = await backfillRepo(DID, { ...baseDeps, fetchFn })
    expect(second).toMatchObject({ complete: true, unchanged: true })
  })

  it('re-walks when the rev changes, reusing the cached PDS resolution', async () => {
    const config = {
      pdsByDid: { [DID]: PDS },
      revByDid: { [DID]: 'rev-1' },
      records: RECORDS,
    }
    const { fetchFn, calls } = makeFetch(config)
    await backfillRepo(DID, { ...baseDeps, fetchFn })

    config.revByDid[DID] = 'rev-2'
    const mark = calls.length
    const second = await backfillRepo(DID, { ...baseDeps, fetchFn })
    expect(second).toMatchObject({ events: 1, complete: true })
    const since = calls.slice(mark)
    expect(since.some((u) => u.includes('listRecords'))).toBe(true)
    expect(since.some((u) => u.startsWith(PLC))).toBe(false)
  })

  it('falls back to a fresh PDS resolution when the cached endpoint is dead', async () => {
    await setRepoState(DID, {
      pds: 'https://dead.example',
      pdsAt: Date.now(),
      rev: 'rev-old',
    })
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      revByDid: { [DID]: 'rev-1' },
      records: RECORDS,
    })
    const res = await backfillRepo(DID, { ...baseDeps, fetchFn })
    expect(res).toMatchObject({ events: 1, complete: true })
    // The healed state points at the live PDS with the fresh rev.
    expect(await getRepoState(DID)).toMatchObject({ pds: PDS, rev: 'rev-1' })
  })

  it('does not stamp a rev for an incomplete walk', async () => {
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      revByDid: { [DID]: 'rev-1' },
      records: RECORDS,
    })
    const failing: FetchLike = async (url) =>
      url.includes('com.atproto.repo.listRecords')
        ? jsonRes({}, false, 500)
        : fetchFn(url)
    const res = await backfillRepo(DID, { ...baseDeps, fetchFn: failing })
    expect(res.complete).toBe(false)
    // The PDS resolution is still cached, but a partial walk must not let a
    // later matching rev probe skip the tail it never saw.
    const state = await getRepoState(DID)
    expect(state.pds).toBe(PDS)
    expect(state.rev).toBeUndefined()
  })

  it('walks normally when the PDS does not answer getLatestCommit', async () => {
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      records: RECORDS,
    })
    const res = await backfillRepo(DID, { ...baseDeps, fetchFn })
    expect(res).toMatchObject({ events: 1, complete: true })
    const state = await getRepoState(DID)
    expect(state.pds).toBe(PDS)
    expect(state.rev).toBeUndefined()
  })

  it('re-resolves the DID document once the cached PDS ages past the TTL', async () => {
    // A migrated repo's old host can answer getLatestCommit with a frozen rev
    // forever, so the cache must not be self-renewing: without the TTL the
    // DID document would never be consulted again.
    const { fetchFn, calls } = makeFetch({
      pdsByDid: { [DID]: PDS },
      revByDid: { [DID]: 'rev-1' },
      records: RECORDS,
    })
    await backfillRepo(DID, { ...baseDeps, fetchFn })
    const cached = await getRepoState(DID)
    expect(cached.pdsAt).toBeTypeOf('number')

    // Age the resolution out, leaving the matching rev in place.
    const agedAt = Date.now() - 60_000
    await setRepoState(DID, { ...cached, pdsAt: agedAt })
    const mark = calls.length
    const res = await backfillRepo(DID, {
      ...baseDeps,
      fetchFn,
      pdsTtlMs: 30_000,
    })
    const since = calls.slice(mark)
    expect(since.some((u) => u.startsWith(PLC))).toBe(true)
    // Re-resolution landed on the same live host and the rev still matches, so
    // the walk is still skipped — the TTL costs one PLC round trip, not a walk.
    expect(res).toMatchObject({ unchanged: true, complete: true })
    expect(since.some((u) => u.includes('listRecords'))).toBe(false)
    expect((await getRepoState(DID)).pdsAt).toBeGreaterThan(agedAt)
  })

  it('probes getLatestCommit once when re-resolution lands on the probed host', async () => {
    // The cached endpoint is fresh and correct but the probe failed
    // transiently; re-resolving must not re-ask the same host for the same
    // answer.
    const { fetchFn, calls } = makeFetch({
      pdsByDid: { [DID]: PDS },
      records: RECORDS,
    })
    await setRepoState(DID, { pds: PDS, pdsAt: Date.now() - 60_000 })
    await backfillRepo(DID, { ...baseDeps, fetchFn, pdsTtlMs: 30_000 })
    const probes = calls.filter((u) =>
      u.includes('com.atproto.sync.getLatestCommit'),
    )
    expect(probes).toHaveLength(1)
  })

  it('keeps the cached PDS when the rev probe fails transiently', async () => {
    // 429/5xx/timeout says nothing about where the repo lives. Re-resolving
    // would turn one failed round trip into three against the same busy host.
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      revByDid: { [DID]: 'rev-1' },
      records: RECORDS,
    })
    await backfillRepo(DID, { ...baseDeps, fetchFn })

    const { fetchFn: live, calls } = makeFetch({
      pdsByDid: { [DID]: PDS },
      revByDid: { [DID]: 'rev-1' },
      records: RECORDS,
    })
    const throttled: FetchLike = async (url) =>
      url.includes('com.atproto.sync.getLatestCommit')
        ? jsonRes({}, false, 429)
        : live(url)
    const res = await backfillRepo(DID, { ...baseDeps, fetchFn: throttled })
    // No PLC lookup, and the walk runs because the rev is unknown — never
    // skipped on an unverified rev.
    expect(calls.some((u) => u.startsWith(PLC))).toBe(false)
    expect(res).toMatchObject({ events: 1, complete: true })
    expect(res.unchanged).toBeUndefined()
    // The complete walk supersets the stored rev, so it survives the failure.
    expect((await getRepoState(DID)).rev).toBe('rev-1')
  })

  it('stamps the rev after a failed presence heal and retries just the heal', async () => {
    // A repo whose presence record is permanently unreadable must not re-walk
    // its whole event history on every sweep — the failure is recorded on the
    // state instead, and the unchanged-skip retries that one getRecord.
    const config = {
      pdsByDid: { [DID]: PDS },
      revByDid: { [DID]: 'rev-1' },
      records: RECORDS,
    }
    const { fetchFn } = makeFetch(config)
    let failPresence = true
    const flaky: FetchLike = async (url) =>
      failPresence && url.includes('com.atproto.repo.getRecord')
        ? jsonRes({}, false, 500)
        : fetchFn(url)

    const first = await backfillRepo(DID, { ...baseDeps, fetchFn: flaky })
    expect(first).toMatchObject({ presence: 'failed', complete: true })
    // A flaky presence read must not re-walk the event history early either.
    expect(await getRepoState(DID)).toMatchObject({
      pds: PDS,
      rev: 'rev-1',
      presenceFailed: true,
    })

    // Next sweep: the rev still matches, so the walk is skipped — but the
    // recorded failure means the presence read is retried.
    config.records[VENUE_PROFILE_COLLECTION] = [
      { rkey: VENUE_PROFILE_RKEY, value: { name: 'OHM' } },
    ]
    failPresence = false
    const second = await backfillRepo(DID, { ...baseDeps, fetchFn: flaky })
    expect(second).toMatchObject({
      unchanged: true,
      events: 0,
      presence: 'synced',
    })
    expect(await getVenuePresence(DID)).toContain('OHM')
    // Healed: the flag is cleared, so later skips cost nothing again.
    expect((await getRepoState(DID)).presenceFailed).toBeUndefined()

    const third = await backfillRepo(DID, { ...baseDeps, fetchFn: flaky })
    expect(third.presence).toBeUndefined()
  })

  it('walks the cached PDS when the DID document cannot be re-resolved', async () => {
    // A PLC outage or rate-limit is no reason to drop a known-good endpoint:
    // the repo would error out as unresolved-pds without a single listRecords
    // call, even with a working host in hand.
    await setRepoState(DID, { pds: PDS, pdsAt: Date.now() - 60_000 })
    const { fetchFn } = makeFetch({ records: RECORDS }) // PLC 404s: no pdsByDid
    const res = await backfillRepo(DID, {
      ...baseDeps,
      fetchFn,
      pdsTtlMs: 30_000,
    })
    expect(res).toMatchObject({ events: 1, complete: true })
    expect(res.error).toBeUndefined()
    // pdsAt is left stale so the re-resolution is retried next sweep.
    expect((await getRepoState(DID)).pdsAt).toBeLessThan(Date.now() - 30_000)
  })

  it('keeps the cached PDS when the probe 404s without saying the repo moved', async () => {
    // A PDS that simply does not route getLatestCommit answers 404 for every
    // repo it holds. Reading that as a migration would discard a known-good
    // endpoint every sweep and strand the repo as unresolved-pds through any
    // PLC hiccup.
    await setRepoState(DID, { pds: PDS, pdsAt: Date.now() })
    const { fetchFn } = makeFetch({ records: RECORDS }) // PLC 404s too
    const unrouted: FetchLike = async (url) =>
      url.includes('com.atproto.sync.getLatestCommit')
        ? jsonRes({}, false, 404)
        : fetchFn(url)
    const res = await backfillRepo(DID, { ...baseDeps, fetchFn: unrouted })
    expect(res).toMatchObject({ events: 1, complete: true })
    expect(res.error).toBeUndefined()
    expect((await getRepoState(DID)).pds).toBe(PDS)
  })

  it('errors out when the probe says the repo is gone and resolution fails', async () => {
    // Nothing left to fall back to: the cached host disowned the repo.
    await setRepoState(DID, { pds: 'https://dead.example', pdsAt: Date.now() })
    const { fetchFn } = makeFetch({ records: RECORDS })
    const res = await backfillRepo(DID, { ...baseDeps, fetchFn })
    expect(res.error).toBe('unresolved-pds')
  })
})

describe('backfillDueRepos repo-state prefetch (VEN-835)', () => {
  const EVENT_COLLECTION = 'community.lexicon.calendar.event'

  it('hands workers the bulk-read states instead of a per-repo lookup', async () => {
    await addKnownRepo(DID)
    const { fetchFn, calls } = makeFetch({
      pdsByDid: { [DID]: PDS },
      revByDid: { [DID]: 'rev-1' },
      records: {
        [EVENT_COLLECTION]: [
          {
            rkey: 'evt1',
            value: { name: 'Show', createdAt: '2026-08-01T00:00:00Z' },
          },
        ],
      },
    })
    const getRepoStateFn = vi.fn(async () => ({}))
    const results = await backfillDueRepos({
      fetchFn,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
      eventCollections: [EVENT_COLLECTION],
      cutoffMs: 0,
      getRepoStatesFn: async () => ({
        [DID]: {
          pds: PDS,
          pdsAt: Date.now(),
          rev: 'rev-1',
          gen: STORE_GENERATION,
        },
      }),
      getRepoStateFn,
    })
    // An explicit per-repo reader still wins (callers can override), but the
    // sweep's own default comes from the single bulk read.
    expect(getRepoStateFn).toHaveBeenCalled()
    expect(calls.some((u) => u.includes('listRecords'))).toBe(true)

    const getRepoStatesFn = vi.fn(async (_dids: string[]) => ({
      [DID]: {
        pds: PDS,
        pdsAt: Date.now(),
        rev: 'rev-1',
        gen: STORE_GENERATION,
      },
    }))
    const second = await backfillDueRepos({
      fetchFn,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
      eventCollections: [EVENT_COLLECTION],
      cutoffMs: 0,
      resyncMs: 0,
      getRepoStatesFn,
    })
    expect(results).toHaveLength(1)
    expect(second[0]).toMatchObject({ unchanged: true, complete: true })
    // Scoped to the batch, not the whole repo-state hash.
    expect(getRepoStatesFn).toHaveBeenCalledTimes(1)
    expect(getRepoStatesFn.mock.calls[0][0]).toEqual([DID])
  })

  it('does not ask for state under a handle-form seed', async () => {
    // State is keyed by the DID a repo resolves to, and the walk is what
    // resolves it — a handle can never be a hash field.
    vi.stubEnv('VENUE_SEED_DIDS', 'venue.example')
    const { fetchFn } = makeFetch({
      handleDid: { 'venue.example': DID },
      pdsByDid: { [DID]: PDS },
      records: {},
    })
    const getRepoStatesFn = vi.fn(async (_dids: string[]) => ({}))
    await backfillDueRepos({
      fetchFn,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
      eventCollections: [EVENT_COLLECTION],
      cutoffMs: 0,
      getRepoStatesFn,
    })
    expect(getRepoStatesFn.mock.calls[0][0]).toEqual([])
    vi.unstubAllEnvs()
  })
})

describe('backfillRepo extras target resolution (VEN-835)', () => {
  const PRIMARY = 'community.lexicon.calendar.event'
  const SMOKESIGNAL = 'events.smokesignal.calendar.event'
  const baseDeps = {
    plcDirectoryUrl: PLC,
    appViewUrl: APPVIEW,
    cutoffMs: Date.parse('2026-07-01T00:00:00Z'),
  }

  it('attaches a same-rkey sidecar to the event in a non-primary configured collection', async () => {
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      records: {
        [SMOKESIGNAL]: [
          {
            rkey: 'evt1',
            value: { name: 'Smoke Show', createdAt: '2026-08-01T00:00:00Z' },
          },
        ],
        'com.venuecms.event.extras': [
          { rkey: 'evt1', value: { artists: [{ name: 'Headliner' }] } },
        ],
      },
    })
    const res = await backfillRepo(DID, {
      ...baseDeps,
      fetchFn,
      eventCollections: [PRIMARY, SMOKESIGNAL],
    })
    expect(res).toMatchObject({ events: 1, extras: 1, complete: true })
    const stored = await loadAllEvents()
    expect(stored).toHaveLength(1)
    expect(stored[0].uri).toBe(`at://${DID}/${SMOKESIGNAL}/evt1`)
    expect(stored[0].artists?.map((a) => a.name)).toEqual(['Headliner'])
  })

  it('skips a sidecar whose event the horizon skipped, leaving no orphan', async () => {
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      records: {
        [PRIMARY]: [
          {
            rkey: 'old1',
            value: {
              name: 'Ancient',
              createdAt: '2020-01-01T00:00:00Z',
              startsAt: '2020-01-02T00:00:00Z',
            },
          },
        ],
        'com.venuecms.event.extras': [
          { rkey: 'old1', value: { artists: [{ name: 'Ghost' }] } },
        ],
      },
    })
    const res = await backfillRepo(DID, {
      ...baseDeps,
      fetchFn,
      eventCollections: [PRIMARY],
    })
    expect(res).toMatchObject({ events: 0, extras: 0, complete: true })
  })

  it('passes a cross-repo strong ref through unchecked', async () => {
    // The ref's repo isn't the one this walk ingested, so the target can't
    // be narrowed here — the write goes through and joins (or stays inert)
    // on that repo's own events.
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      records: {
        'com.venuecms.event.extras': [
          {
            rkey: 'evt1',
            value: {
              event: 'at://did:plc:other/community.lexicon.calendar.event/zz',
              artists: [{ name: 'Guest' }],
            },
          },
        ],
      },
    })
    const res = await backfillRepo(DID, {
      ...baseDeps,
      fetchFn,
      eventCollections: [PRIMARY],
    })
    expect(res).toMatchObject({ events: 0, extras: 1, complete: true })
  })

  it('treats an empty-artist sidecar as a delete, not a synced extra', async () => {
    // A stale sidecar from an earlier sync that the publisher has since
    // emptied out must be deleted, and must not count as a synced extra.
    await upsertExtras(
      { did: DID, rkey: 'evt1' },
      { artists: [{ name: 'Stale Act', order: 0 }] },
    )
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      records: {
        [PRIMARY]: [
          {
            rkey: 'evt1',
            value: { name: 'Show', createdAt: '2026-08-01T00:00:00Z' },
          },
        ],
        'com.venuecms.event.extras': [{ rkey: 'evt1', value: { artists: [] } }],
      },
    })
    const res = await backfillRepo(DID, {
      ...baseDeps,
      fetchFn,
      eventCollections: [PRIMARY],
    })
    expect(res).toMatchObject({ events: 1, extras: 0, complete: true })
    const stored = await loadAllEvents()
    expect(stored[0].artists).toBeUndefined()
  })

  it('still resolves sidecars when the batched event write rejects', async () => {
    // upsertEvents is chunked and non-atomic, so a rejection can still have
    // committed most of the batch. Keying the sidecar pass off the failure
    // would drop every sidecar in the repo, including those whose events
    // landed.
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      records: {
        [PRIMARY]: [
          {
            rkey: 'evt1',
            value: { name: 'Show', createdAt: '2026-08-01T00:00:00Z' },
          },
        ],
        'com.venuecms.event.extras': [
          { rkey: 'evt1', value: { artists: [{ name: 'Headliner' }] } },
        ],
      },
    })
    const res = await backfillRepo(DID, {
      ...baseDeps,
      fetchFn,
      eventCollections: [PRIMARY],
      upsertEventsFn: async () => {
        throw new Error('store down')
      },
    })
    // The walk is incomplete (so it retries soon) but the sidecar was written.
    expect(res).toMatchObject({ events: 0, extras: 1, complete: false })
  })

  it('does not stamp a rev when a sidecar write fails', async () => {
    // With the rev-skip in place, a swallowed sidecar failure would be stamped
    // as a complete walk and the lost artists would never be retried until the
    // repo publishes again.
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      revByDid: { [DID]: 'rev-1' },
      records: {
        [PRIMARY]: [
          {
            rkey: 'evt1',
            value: { name: 'Show', createdAt: '2026-08-01T00:00:00Z' },
          },
        ],
        'com.venuecms.event.extras': [
          { rkey: 'evt1', value: { artists: [{ name: 'Headliner' }] } },
        ],
      },
    })
    const res = await backfillRepo(DID, {
      ...baseDeps,
      fetchFn,
      eventCollections: [PRIMARY],
      upsertExtrasFn: async () => {
        throw new Error('store down')
      },
    })
    expect(res).toMatchObject({ events: 1, extras: 0, complete: false })
    expect((await getRepoState(DID)).rev).toBeUndefined()
  })
})

describe('registerSeedDids', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('registers env seed DIDs in one batch, dropping handles', async () => {
    vi.stubEnv('VENUE_SEED_DIDS', 'did:plc:a, venue.example, did:plc:b')
    await registerSeedDids()
    expect((await getKnownRepos()).sort()).toEqual(['did:plc:a', 'did:plc:b'])
  })

  it('re-registers after the store loses the known-repo set', async () => {
    // Deliberately not guarded per process: a guard pinned to the lambda's
    // lifetime would keep this a no-op after a store flush/eviction and
    // silently drop the seeds until a restart. The SADD is idempotent, so the
    // repeat costs one write per trigger.
    vi.stubEnv('VENUE_SEED_DIDS', 'did:plc:a')
    await registerSeedDids()
    delete (globalThis as Record<string, unknown>)[
      '__venue_events_memory_store__'
    ]
    await registerSeedDids()
    expect(await getKnownRepos()).toEqual(['did:plc:a'])
  })

  it('registers nothing when no seeds are configured', async () => {
    vi.stubEnv('VENUE_SEED_DIDS', '')
    await registerSeedDids()
    expect(await getKnownRepos()).toEqual([])
  })
})

describe('unavailable accounts (VEN-835)', () => {
  const EVENT_COLLECTION = 'community.lexicon.calendar.event'
  const baseDeps = {
    plcDirectoryUrl: PLC,
    appViewUrl: APPVIEW,
    eventCollections: [EVENT_COLLECTION],
    cutoffMs: 0,
  }

  it('stops without walking when the probe says the account is gone', async () => {
    // Deactivated/takendown/tombstoned is not a migration: re-resolving
    // returns the same host, and walking it spends a listRecords per
    // collection to be told the same thing on every retry cycle.
    await setRepoState(DID, { pds: PDS, pdsAt: Date.now() })
    const { fetchFn, calls } = makeFetch({ pdsByDid: { [DID]: PDS } })
    const gone: FetchLike = async (url) =>
      url.includes('com.atproto.sync.getLatestCommit')
        ? jsonRes({ error: 'RepoDeactivated' }, false, 400)
        : fetchFn(url)
    const res = await backfillRepo(DID, { ...baseDeps, fetchFn: gone })
    expect(res.error).toBe('repo-unavailable')
    expect(calls.some((u) => u.includes('listRecords'))).toBe(false)
    expect(calls.some((u) => u.startsWith(PLC))).toBe(false)
  })

  it('re-resolves a migrated repo rather than giving up on it', async () => {
    // RepoNotFound only says "not on this host".
    await setRepoState(DID, { pds: 'https://old.example', pdsAt: Date.now() })
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      revByDid: { [DID]: 'rev-1' },
      records: {
        [EVENT_COLLECTION]: [
          {
            rkey: 'evt1',
            value: { name: 'Show', createdAt: '2026-08-01T00:00:00Z' },
          },
        ],
      },
    })
    const res = await backfillRepo(DID, { ...baseDeps, fetchFn })
    expect(res).toMatchObject({ events: 1, complete: true })
    expect((await getRepoState(DID)).pds).toBe(PDS)
  })
})

describe('backfillRepos sweep deadline', () => {
  it('stops picking repos once the deadline has passed', async () => {
    // The cron run must return its trim, feed-index pass, and status JSON
    // before the platform's maxDuration kills it wholesale; an expired
    // deadline means walk nothing — the unwalked repos stay unstamped, sort
    // stalest, and lead the next sweep's batch.
    const { fetchFn, calls } = makeFetch({})
    const results = await backfillRepos(['did:plc:a', 'did:plc:b'], {
      fetchFn,
      deadlineMs: Date.now() - 1,
      getRepoStateFn: async () => ({}),
    })
    expect(results).toEqual([])
    expect(calls).toEqual([])
  })

  it('walks the batch under a live deadline', async () => {
    const { fetchFn } = makeFetch({})
    const results = await backfillRepos(['did:plc:a'], {
      fetchFn,
      deadlineMs: Date.now() + 60_000,
      getRepoStateFn: async () => ({}),
    })
    expect(results).toHaveLength(1)
  })
})

describe('paginateXrpc empty-page verdict', () => {
  // listAllRecords opts in (a truncated list read as complete would have the
  // reconcile delete the tail); the relay discovery walk must not, because
  // `failed` there suppresses the discovery stamp and would repeat the whole
  // 25x2000 relay walk on every tick.
  const emptyThenCursor: FetchLike = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ records: [], cursor: 'more' }),
  })

  it('defaults to treating it as the end of the list', async () => {
    const { rows, failed } = await paginateXrpc(
      () => 'https://relay.example/xrpc/com.atproto.sync.listReposByCollection',
      'records',
      emptyThenCursor,
    )
    expect(rows).toEqual([])
    expect(failed).toBe(false)
  })

  it('reports it partial when the caller opts in', async () => {
    const { failed } = await paginateXrpc(
      () => 'https://pds.example/xrpc/com.atproto.repo.listRecords',
      'records',
      emptyThenCursor,
      { emptyPageIsPartial: true },
    )
    expect(failed).toBe(true)
  })

  it('does not loop forever on a host repeating a stale cursor', async () => {
    let calls = 0
    const counting: FetchLike = async (url) => {
      calls++
      return emptyThenCursor(url)
    }
    await paginateXrpc(
      () => 'https://pds.example/xrpc/com.atproto.repo.listRecords',
      'records',
      counting,
      { emptyPageIsPartial: true },
    )
    expect(calls).toBe(1)
  })
})

describe('paginateXrpc deadline', () => {
  it('ends the walk as partial once the deadline passes, without fetching', async () => {
    // The page cap bounds request count, not wall-clock: a slow-but-alive
    // host can hold a sweep worker long past the sweep deadline that only
    // gates repo pickup. The per-page check caps the overshoot at one page
    // and marks the read partial so the walk is never stamped complete.
    const calls: string[] = []
    const fetchFn: FetchLike = async (url) => {
      calls.push(url)
      return { ok: true, status: 200, json: async () => ({ records: [] }) }
    }
    const { rows, failed } = await paginateXrpc(
      () => 'https://pds.example/xrpc/com.atproto.repo.listRecords',
      'records',
      fetchFn,
      { maxPages: 50, deadlineMs: Date.now() - 1 },
    )
    expect(rows).toEqual([])
    expect(failed).toBe(true)
    expect(calls).toEqual([])
  })
})

const EVENT_COLLECTION = 'community.lexicon.calendar.event'

describe('staleEventUris', () => {
  const walked = new Set([
    EVENT_COLLECTION,
    'events.smokesignal.calendar.event',
  ])

  it('names the stored URIs the walk did not re-affirm', () => {
    expect(
      staleEventUris(
        [
          `at://${DID}/${EVENT_COLLECTION}/kept`,
          `at://${DID}/${EVENT_COLLECTION}/gone`,
        ],
        new Set([`at://${DID}/${EVENT_COLLECTION}/kept`]),
        walked,
      ),
    ).toEqual([`at://${DID}/${EVENT_COLLECTION}/gone`])
  })

  it('leaves collections the walk never read alone', () => {
    // The store can hold events in a collection this deployment no longer
    // configures. The walk never asked the PDS about them, so their absence
    // from its records carries no information — judging them would delete
    // every such event the first time the config narrowed.
    expect(
      staleEventUris(
        [`at://${DID}/com.example.retired.event/old`],
        new Set(),
        walked,
      ),
    ).toEqual([])
  })

  it('ignores a stored URI that does not parse', () => {
    expect(staleEventUris(['not-an-at-uri'], new Set(), walked)).toEqual([])
  })
})

describe('backfillRepo reconcile', () => {
  // One walked event plus whatever the store is said to already hold.
  function reconcileSetup(opts: {
    records?: Array<{ rkey: string; value: Record<string, unknown> }>
    storedUris: string[]
    reconcileMax?: number
    deleteEventFn?: (uri: string) => Promise<void>
    loadEventUrisFn?: () => Promise<Map<string, string[]>>
  }) {
    const deleted: string[] = []
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      // getLatestCommit must answer: the reconcile only acts on a host that
      // affirmed it holds the repo.
      revByDid: { [DID]: 'rev-1' },
      records: {
        [EVENT_COLLECTION]: opts.records ?? [
          {
            rkey: 'kept',
            value: {
              name: 'Still On',
              createdAt: '2026-08-01T00:00:00Z',
              startsAt: '2026-09-10T18:00:00Z',
            },
          },
        ],
      },
    })
    const run = () =>
      backfillRepo(DID, {
        fetchFn,
        plcDirectoryUrl: PLC,
        appViewUrl: APPVIEW,
        eventCollections: [EVENT_COLLECTION],
        cutoffMs: Date.parse('2026-07-01T00:00:00Z'),
        loadEventUrisFn:
          opts.loadEventUrisFn ??
          (async () => new Map([[DID, opts.storedUris]])),
        deleteEventFn:
          opts.deleteEventFn ??
          (async (uri: string) => {
            deleted.push(uri)
          }),
        ...(opts.reconcileMax === undefined
          ? {}
          : { reconcileMax: opts.reconcileMax }),
      })
    return { run, deleted }
  }

  it('removes an indexed event whose record the PDS no longer serves', async () => {
    // The firehose delete op is the only other removal path and it has ~24h
    // retention, so a delete committed during a longer outage is lost. A
    // complete walk is authoritative: what it does not list is gone.
    const { run, deleted } = reconcileSetup({
      storedUris: [
        `at://${DID}/${EVENT_COLLECTION}/kept`,
        `at://${DID}/${EVENT_COLLECTION}/cancelled`,
      ],
    })
    const res = await run()
    expect(res.removed).toBe(1)
    expect(deleted).toEqual([`at://${DID}/${EVENT_COLLECTION}/cancelled`])
    // A removal demotes the walk so a second read of the PDS has to agree
    // before the rev is stamped (see the call site).
    expect(res.complete).toBe(false)
    expect((await getRepoState(DID)).rev).toBeUndefined()
  })

  it('evicts an event an update re-dated out of the ingest horizon', async () => {
    // applyCommit evicts for exactly this case on the firehose path. Without
    // the same rule here, the stale in-horizon copy keeps serving a wrong
    // future date until the trim reaches *that* date.
    const { run, deleted } = reconcileSetup({
      records: [
        {
          rkey: 'redated',
          value: {
            name: 'Moved To Last Year',
            createdAt: '2025-01-01T00:00:00Z',
            startsAt: '2025-02-01T18:00:00Z',
          },
        },
        {
          rkey: 'kept',
          value: {
            name: 'Still On',
            createdAt: '2026-08-01T00:00:00Z',
            startsAt: '2026-09-10T18:00:00Z',
          },
        },
      ],
      storedUris: [
        `at://${DID}/${EVENT_COLLECTION}/kept`,
        `at://${DID}/${EVENT_COLLECTION}/redated`,
      ],
    })
    const res = await run()
    expect(res.skipped).toBe(1)
    expect(res.removed).toBe(1)
    expect(deleted).toEqual([`at://${DID}/${EVENT_COLLECTION}/redated`])
  })

  it('evicts an event whose record no longer parses as one', async () => {
    const { run, deleted } = reconcileSetup({
      records: [
        { rkey: 'broken', value: { name: '' } },
        {
          rkey: 'kept',
          value: {
            name: 'Still On',
            createdAt: '2026-08-01T00:00:00Z',
            startsAt: '2026-09-10T18:00:00Z',
          },
        },
      ],
      storedUris: [
        `at://${DID}/${EVENT_COLLECTION}/kept`,
        `at://${DID}/${EVENT_COLLECTION}/broken`,
      ],
    })
    expect((await run()).removed).toBe(1)
    expect(deleted).toEqual([`at://${DID}/${EVENT_COLLECTION}/broken`])
  })

  it('removes nothing when every stored event is re-affirmed', async () => {
    const { run, deleted } = reconcileSetup({
      storedUris: [`at://${DID}/${EVENT_COLLECTION}/kept`],
    })
    expect((await run()).removed).toBe(0)
    expect(deleted).toEqual([])
  })

  it('leaves a partial walk alone', async () => {
    // A failed page is indistinguishable from a repo that deleted its tail.
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      revByDid: { [DID]: 'rev-1' },
    })
    const deleted: string[] = []
    const failing: FetchLike = async (url) =>
      url.includes('com.atproto.repo.listRecords')
        ? { ok: false, status: 503, json: async () => ({}) }
        : fetchFn(url)
    const res = await backfillRepo(DID, {
      fetchFn: failing,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
      eventCollections: [EVENT_COLLECTION],
      cutoffMs: Date.parse('2026-07-01T00:00:00Z'),
      loadEventUrisFn: async () =>
        new Map([[DID, [`at://${DID}/${EVENT_COLLECTION}/live`]]]),
      deleteEventFn: async (uri: string) => {
        deleted.push(uri)
      },
    })
    expect(res.complete).toBe(false)
    expect(res.removed).toBe(0)
    expect(deleted).toEqual([])
  })

  it('declines for a collection that came back empty', async () => {
    // A host that 200s an empty record list for a repo it holds reads exactly
    // like a venue that deleted everything. The ambiguous case must not cost
    // a whole catalogue; those events still age out on the horizon.
    const { run, deleted } = reconcileSetup({
      records: [],
      storedUris: [`at://${DID}/${EVENT_COLLECTION}/live`],
    })
    const res = await run()
    expect(res.complete).toBe(true)
    expect(res.removed).toBe(0)
    expect(deleted).toEqual([])
  })

  it('refuses past the blast-radius cap without stamping the rev', async () => {
    const { run, deleted } = reconcileSetup({
      storedUris: [
        `at://${DID}/${EVENT_COLLECTION}/kept`,
        `at://${DID}/${EVENT_COLLECTION}/a`,
        `at://${DID}/${EVENT_COLLECTION}/b`,
      ],
      reconcileMax: 1,
    })
    const res = await run()
    expect(res.removed).toBe(0)
    expect(deleted).toEqual([])
    // A stamped rev would seal the repo behind the unchanged-skip, so raising
    // the cap in response to the warning would do nothing until the venue
    // next committed.
    expect(res.complete).toBe(false)
    expect((await getRepoState(DID)).rev).toBeUndefined()
  })

  it('is switched off entirely by a zero cap', async () => {
    // The shape an operator reaches for to stop removals. It must not instead
    // route every repo into the refusal branch, which reports failure and
    // would disable the rev-skip network-wide.
    const { run, deleted } = reconcileSetup({
      storedUris: [
        `at://${DID}/${EVENT_COLLECTION}/kept`,
        `at://${DID}/${EVENT_COLLECTION}/cancelled`,
      ],
      reconcileMax: 0,
    })
    const res = await run()
    expect(res.removed).toBe(0)
    expect(deleted).toEqual([])
    expect(res.complete).toBe(true)
  })

  it('declines when the stored-URI snapshot cannot be read', async () => {
    const { run, deleted } = reconcileSetup({
      storedUris: [],
      loadEventUrisFn: async () => {
        throw new Error('store down')
      },
    })
    expect((await run()).removed).toBe(0)
    expect(deleted).toEqual([])
  })

  it('demotes the walk when a removal fails, so the rev is not stamped', async () => {
    // The rev stamp is what would pin the stale events: a rev-skipped repo is
    // never re-walked until it publishes again, and nothing else reaches them
    // before the horizon trim.
    const { run } = reconcileSetup({
      storedUris: [
        `at://${DID}/${EVENT_COLLECTION}/kept`,
        `at://${DID}/${EVENT_COLLECTION}/cancelled`,
      ],
      deleteEventFn: async () => {
        throw new Error('delete failed')
      },
    })
    const res = await run()
    expect(res.removed).toBe(0)
    expect(res.complete).toBe(false)
    expect((await getRepoState(DID)).rev).toBeUndefined()
  })

  it('drops a deleted record from the live store, end to end', async () => {
    // The injected-dep tests above pin the decision; this one pins that the
    // decision actually reaches the store the read path serves from.
    const future = new Date(Date.now() + 14 * 86_400_000).toISOString()
    const both = {
      pdsByDid: { [DID]: PDS },
      revByDid: { [DID]: 'rev-1' },
      records: {
        [EVENT_COLLECTION]: [
          {
            rkey: 'stays',
            value: { name: 'Stays', createdAt: future, startsAt: future },
          },
          {
            rkey: 'goes',
            value: { name: 'Goes', createdAt: future, startsAt: future },
          },
        ],
      },
    }
    const deps = {
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
      eventCollections: [EVENT_COLLECTION],
    }
    await backfillRepo(DID, { ...deps, fetchFn: makeFetch(both).fetchFn })
    expect((await loadAllEvents()).map((e) => e.name).sort()).toEqual([
      'Goes',
      'Stays',
    ])

    // Same repo, one record withdrawn — and a moved rev, since withdrawing it
    // is a commit.
    const after = makeFetch({
      pdsByDid: { [DID]: PDS },
      revByDid: { [DID]: 'rev-2' },
      records: {
        [EVENT_COLLECTION]: [both.records[EVENT_COLLECTION][0]],
      },
    })
    const res = await backfillRepo(DID, { ...deps, fetchFn: after.fetchFn })
    expect(res.removed).toBe(1)
    expect((await loadAllEvents()).map((e) => e.name)).toEqual(['Stays'])
  })
})

describe('backfillRepo reconcile guards', () => {
  const OTHER_COLLECTION = 'events.smokesignal.calendar.event'

  it('judges only the collections that answered with records', async () => {
    // A PDS that serves one configured collection and 200s an empty list for
    // the other must not have the good answer vouch for the bad one.
    const future = new Date(Date.now() + 14 * 86_400_000).toISOString()
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      revByDid: { [DID]: 'rev-1' },
      records: {
        [EVENT_COLLECTION]: [
          {
            rkey: 'kept',
            value: { name: 'Kept', createdAt: future, startsAt: future },
          },
        ],
        [OTHER_COLLECTION]: [],
      },
    })
    const deleted: string[] = []
    const res = await backfillRepo(DID, {
      fetchFn,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
      eventCollections: [EVENT_COLLECTION, OTHER_COLLECTION],
      loadEventUrisFn: async () =>
        new Map([
          [
            DID,
            [
              `at://${DID}/${EVENT_COLLECTION}/kept`,
              `at://${DID}/${EVENT_COLLECTION}/gone`,
              // Stored under the collection that answered with nothing.
              `at://${DID}/${OTHER_COLLECTION}/unjudged`,
            ],
          ],
        ]),
      deleteEventFn: async (uri: string) => {
        deleted.push(uri)
      },
    })
    expect(res.removed).toBe(1)
    expect(deleted).toEqual([`at://${DID}/${EVENT_COLLECTION}/gone`])
  })

  it('stops removing at the sweep deadline and reports the walk incomplete', async () => {
    // The walk's own stage checks would stand the reconcile down if the
    // deadline had already passed, so the loop's check only matters for a
    // deadline crossed *during* the removals. Fake timers are what let the
    // first removal cross it deterministically.
    const future = new Date(Date.now() + 14 * 86_400_000).toISOString()
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      revByDid: { [DID]: 'rev-1' },
      records: {
        [EVENT_COLLECTION]: [
          {
            rkey: 'kept',
            value: { name: 'Kept', createdAt: future, startsAt: future },
          },
        ],
      },
    })
    const deleted: string[] = []
    vi.useFakeTimers()
    try {
      const res = await backfillRepo(DID, {
        fetchFn,
        plcDirectoryUrl: PLC,
        appViewUrl: APPVIEW,
        eventCollections: [EVENT_COLLECTION],
        deadlineMs: Date.now() + 60_000,
        loadEventUrisFn: async () =>
          new Map([
            [
              DID,
              [
                `at://${DID}/${EVENT_COLLECTION}/kept`,
                `at://${DID}/${EVENT_COLLECTION}/first`,
                `at://${DID}/${EVENT_COLLECTION}/second`,
              ],
            ],
          ]),
        deleteEventFn: async (uri: string) => {
          deleted.push(uri)
          vi.advanceTimersByTime(120_000)
        },
      })
      expect(deleted).toEqual([`at://${DID}/${EVENT_COLLECTION}/first`])
      expect(res.removed).toBe(1)
      expect(res.complete).toBe(false)
      expect((await getRepoState(DID)).rev).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('re-walks a repo whose rev was stamped by an additive generation', async () => {
    // The whole reconcile would be inert on existing data without this: every
    // rev in the store was stamped by a walk that never removed anything, so
    // it cannot vouch for an absence.
    const future = new Date(Date.now() + 14 * 86_400_000).toISOString()
    const { fetchFn, calls } = makeFetch({
      pdsByDid: { [DID]: PDS },
      revByDid: { [DID]: 'rev-1' },
      records: {
        [EVENT_COLLECTION]: [
          {
            rkey: 'kept',
            value: { name: 'Kept', createdAt: future, startsAt: future },
          },
        ],
      },
    })
    const res = await backfillRepo(DID, {
      fetchFn,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
      eventCollections: [EVENT_COLLECTION],
      // A matching rev from the previous generation.
      getRepoStateFn: async () => ({
        pds: PDS,
        pdsAt: Date.now(),
        rev: 'rev-1',
        gen: STORE_GENERATION - 1,
      }),
    })
    expect(res.unchanged).toBeUndefined()
    expect(calls.some((u) => u.includes('listRecords'))).toBe(true)
    expect(res.events).toBe(1)
  })
})

describe('backfillRepo truncation verdict', () => {
  it('reads an empty page with a live cursor as a partial walk', async () => {
    // The repo walk is the caller that must take the strict verdict: read as
    // the end of the collection, the reconcile would take everything past
    // the truncation point for withdrawn.
    const future = new Date(Date.now() + 14 * 86_400_000).toISOString()
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      revByDid: { [DID]: 'rev-1' },
      pages: {
        [EVENT_COLLECTION]: [
          {
            cursor: '1',
            records: [
              {
                rkey: 'kept',
                value: { name: 'Kept', createdAt: future, startsAt: future },
              },
            ],
          },
          { cursor: '2', records: [] },
        ],
      },
    })
    const deleted: string[] = []
    const res = await backfillRepo(DID, {
      fetchFn,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
      eventCollections: [EVENT_COLLECTION],
      loadEventUrisFn: async () =>
        new Map([
          [
            DID,
            [
              `at://${DID}/${EVENT_COLLECTION}/kept`,
              `at://${DID}/${EVENT_COLLECTION}/truncated-away`,
            ],
          ],
        ]),
      deleteEventFn: async (uri: string) => {
        deleted.push(uri)
      },
    })
    expect(res.complete).toBe(false)
    expect(res.removed).toBe(0)
    expect(deleted).toEqual([])
  })

  it('declines to reconcile from a host that never affirmed the repo', async () => {
    // The PLC-outage fallback walks a TTL-expired cached endpoint with no
    // successful getLatestCommit. A migrated repo's old host still serving
    // its stale record set is exactly that shape.
    const future = new Date(Date.now() + 14 * 86_400_000).toISOString()
    const { fetchFn } = makeFetch({
      // No pdsByDid entry: PLC 404s, so resolution falls back to the cached
      // endpoint below, and getLatestCommit never answers for it.
      records: {
        [EVENT_COLLECTION]: [
          {
            rkey: 'kept',
            value: { name: 'Kept', createdAt: future, startsAt: future },
          },
        ],
      },
    })
    const deleted: string[] = []
    const res = await backfillRepo(DID, {
      fetchFn,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
      eventCollections: [EVENT_COLLECTION],
      // Cached endpoint, resolved long enough ago that the TTL has lapsed.
      getRepoStateFn: async () => ({ pds: PDS, pdsAt: 1 }),
      loadEventUrisFn: async () =>
        new Map([
          [
            DID,
            [
              `at://${DID}/${EVENT_COLLECTION}/kept`,
              `at://${DID}/${EVENT_COLLECTION}/published-after-migration`,
            ],
          ],
        ]),
      deleteEventFn: async (uri: string) => {
        deleted.push(uri)
      },
    })
    // The walk itself succeeded against the cached host — only the removals
    // stand down.
    expect(res.complete).toBe(true)
    expect(res.events).toBe(1)
    expect(res.removed).toBe(0)
    expect(deleted).toEqual([])
  })
})

describe('backfillRepo reconcile host confirmation', () => {
  const OLD_PDS = 'https://old.example'
  const NEW_PDS = 'https://new.example'
  const URI = (rkey: string) => `at://${DID}/${EVENT_COLLECTION}/${rkey}`

  // A walk against a cached endpoint: the probe answers there, and the DID
  // document names whichever host the test wants.
  function migrationFetch(plcNames: string | null) {
    const calls: string[] = []
    const future = new Date(Date.now() + 14 * 86_400_000).toISOString()
    const fetchFn: FetchLike = async (url) => {
      calls.push(url)
      if (url.startsWith(PLC)) {
        if (!plcNames) return jsonRes({}, false, 500)
        return jsonRes({
          service: [{ id: '#atproto_pds', serviceEndpoint: plcNames }],
        })
      }
      if (url.includes('com.atproto.sync.getLatestCommit')) {
        // The abandoned host still answers for the repo, at a frozen rev.
        return url.startsWith(OLD_PDS)
          ? jsonRes({ cid: 'c', rev: 'rev-frozen' })
          : jsonRes({ error: 'RepoNotFound' }, false, 400)
      }
      if (url.includes('com.atproto.repo.listRecords')) {
        const collection = new URL(url).searchParams.get('collection') ?? ''
        if (collection !== EVENT_COLLECTION) return jsonRes({ records: [] })
        return jsonRes({
          records: [
            {
              uri: URI('kept'),
              cid: 'cid-kept',
              value: { name: 'Kept', createdAt: future, startsAt: future },
            },
          ],
        })
      }
      return jsonRes({}, false, 404)
    }
    return { fetchFn, calls }
  }

  function run(
    plcNames: string | null,
    deleted: string[],
    storedUris = [URI('kept'), URI('published-after-migration')],
  ) {
    const { fetchFn, calls } = migrationFetch(plcNames)
    return {
      calls,
      result: backfillRepo(DID, {
        fetchFn,
        plcDirectoryUrl: PLC,
        appViewUrl: APPVIEW,
        eventCollections: [EVENT_COLLECTION],
        // Cached and still inside the TTL, so the walk never consults PLC on
        // its own — the reconcile's confirmation is the only thing that does.
        getRepoStateFn: async () => ({ pds: OLD_PDS, pdsAt: Date.now() }),
        setRepoStateFn: async () => undefined,
        loadEventUrisFn: async () => new Map([[DID, storedUris]]),
        deleteEventFn: async (uri: string) => {
          deleted.push(uri)
        },
      }),
    }
  }

  it('refuses to delete from a host the DID document no longer names', async () => {
    const deleted: string[] = []
    const { result } = run(NEW_PDS, deleted)
    const res = await result
    expect(deleted).toEqual([])
    expect(res.removed).toBe(0)
    expect(res.complete).toBe(false)
  })

  it('clears the cached endpoint when confirmation finds the repo moved', async () => {
    // Otherwise the next walk probes the same abandoned host and refuses
    // again, every sweep, until the TTL lapses.
    const written: RepoState[] = []
    const { fetchFn } = migrationFetch(NEW_PDS)
    await backfillRepo(DID, {
      fetchFn,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
      eventCollections: [EVENT_COLLECTION],
      getRepoStateFn: async () => ({ pds: OLD_PDS, pdsAt: Date.now() }),
      setRepoStateFn: async (_did, state) => {
        written.push(state)
      },
      loadEventUrisFn: async () =>
        new Map([[DID, [URI('kept'), URI('published-after-migration')]]]),
      deleteEventFn: async () => undefined,
    })
    expect(written).toHaveLength(1)
    expect(written[0].pdsAt).toBe(0)
  })

  it('refuses, but keeps the cached endpoint, when the DID document is unreachable', async () => {
    const deleted: string[] = []
    const written: RepoState[] = []
    const { fetchFn } = migrationFetch(null)
    // Inside the TTL, so the walk itself never consults PLC — the reconcile's
    // confirmation is the only caller, and it is what fails here.
    const cachedAt = Date.now()
    const res = await backfillRepo(DID, {
      fetchFn,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
      eventCollections: [EVENT_COLLECTION],
      getRepoStateFn: async () => ({ pds: OLD_PDS, pdsAt: cachedAt }),
      setRepoStateFn: async (_did, state) => {
        written.push(state)
      },
      loadEventUrisFn: async () =>
        new Map([[DID, [URI('kept'), URI('published-after-migration')]]]),
      deleteEventFn: async (uri: string) => {
        deleted.push(uri)
      },
    })
    expect(deleted).toEqual([])
    expect(res.complete).toBe(false)
    // A PLC outage is no reason to drop a known-good endpoint.
    expect(written[0].pdsAt).toBe(cachedAt)
    expect(written[0].pds).toBe(OLD_PDS)
  })

  it('does not consult the DID document when there is nothing to remove', async () => {
    // The confirmation costs a round trip, so it runs only on the walks that
    // would actually delete — not on every steady-state walk.
    const deleted: string[] = []
    const { calls, result } = run(NEW_PDS, deleted, [URI('kept')])
    const res = await result
    expect(res.removed).toBe(0)
    expect(res.complete).toBe(true)
    expect(calls.filter((u) => u.startsWith(PLC))).toEqual([])
  })

  it('does not read the stored-URI snapshot when the reconcile is off', async () => {
    let snapshots = 0
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      revByDid: { [DID]: 'rev-1' },
      records: {
        [EVENT_COLLECTION]: [
          {
            rkey: 'kept',
            value: {
              name: 'Kept',
              createdAt: '2026-08-01T00:00:00Z',
              startsAt: '2026-09-10T18:00:00Z',
            },
          },
        ],
      },
    })
    await backfillRepo(DID, {
      fetchFn,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
      eventCollections: [EVENT_COLLECTION],
      cutoffMs: Date.parse('2026-07-01T00:00:00Z'),
      reconcileMax: 0,
      loadEventUrisFn: async () => {
        snapshots++
        return new Map([[DID, []]])
      },
    })
    expect(snapshots).toBe(0)
  })
})

describe('reconcile sweep budget', () => {
  const future = new Date(Date.now() + 14 * 86_400_000).toISOString()

  // Two repos on one host, each holding one live event and one the host has
  // stopped listing — the shape a shared truncating PDS produces.
  function twoRepoSweep(budget?: ReconcileBudget) {
    const dids = ['did:plc:venueA', 'did:plc:venueB']
    const deleted: string[] = []
    const { fetchFn } = makeFetch({
      pdsByDid: Object.fromEntries(dids.map((d) => [d, PDS])),
      revByDid: Object.fromEntries(dids.map((d) => [d, 'rev-1'])),
      records: {
        [EVENT_COLLECTION]: [
          {
            rkey: 'kept',
            value: { name: 'Kept', createdAt: future, startsAt: future },
          },
        ],
      },
    })
    return {
      dids,
      deleted,
      results: backfillRepos(dids, {
        fetchFn,
        plcDirectoryUrl: PLC,
        appViewUrl: APPVIEW,
        eventCollections: [EVENT_COLLECTION],
        getRepoStateFn: async () => ({}),
        setRepoStateFn: async () => undefined,
        ...(budget ? { reconcileBudget: budget } : {}),
        loadEventUrisFn: async (asked) =>
          new Map(
            asked.map((did) => [
              did,
              [
                `at://${did}/${EVENT_COLLECTION}/kept`,
                `at://${did}/${EVENT_COLLECTION}/unlisted`,
              ],
            ]),
          ),
        deleteEventFn: async (uri: string) => {
          deleted.push(uri)
        },
      }),
    }
  }

  it('spends one shared pool across the sweep, not a cap per repo', async () => {
    // Budget of 1: the first repo's removal takes it, the second is deferred.
    const budget: ReconcileBudget = { remaining: 1 }
    const { deleted, results } = twoRepoSweep(budget)
    const res = await results
    expect(deleted).toHaveLength(1)
    expect(res.reduce((n, r) => n + r.removed, 0)).toBe(1)
    expect(budget.remaining).toBe(0)
  })

  it('defers rather than fails the deferred repo into a stamped state', async () => {
    const { results } = twoRepoSweep({ remaining: 1 })
    const res = await results
    // Both repos end incomplete: the one that removed (so a second read
    // corroborates) and the one that was deferred (so the next sweep, with a
    // fresh pool, reconciles it).
    expect(res.every((r) => r.complete === false)).toBe(true)
  })

  it('reserves the pool before awaiting, so concurrent workers cannot overspend', async () => {
    // backfillRepos walks four repos at a time. A check-now/spend-later pool
    // would let every worker read the same remaining count — exactly the
    // many-repos-one-truncating-host case the pool exists to bound.
    const budget: ReconcileBudget = { remaining: 3 }
    const dids = ['did:plc:v1', 'did:plc:v2', 'did:plc:v3', 'did:plc:v4']
    const deleted: string[] = []
    const { fetchFn } = makeFetch({
      pdsByDid: Object.fromEntries(dids.map((d) => [d, PDS])),
      revByDid: Object.fromEntries(dids.map((d) => [d, 'rev-1'])),
      records: {
        [EVENT_COLLECTION]: [
          {
            rkey: 'kept',
            value: { name: 'Kept', createdAt: future, startsAt: future },
          },
        ],
      },
    })
    await backfillRepos(dids, {
      fetchFn,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
      eventCollections: [EVENT_COLLECTION],
      reconcileBudget: budget,
      getRepoStateFn: async () => ({}),
      setRepoStateFn: async () => undefined,
      loadEventUrisFn: async (asked) =>
        new Map(
          asked.map((did) => [
            did,
            [
              `at://${did}/${EVENT_COLLECTION}/kept`,
              `at://${did}/${EVENT_COLLECTION}/unlisted`,
            ],
          ]),
        ),
      deleteEventFn: async (uri: string) => {
        deleted.push(uri)
      },
    })
    expect(deleted).toHaveLength(3)
    expect(budget.remaining).toBe(0)
  })

  it('hands back a reservation the removals did not spend', async () => {
    const budget: ReconcileBudget = { remaining: 5 }
    const { fetchFn } = makeFetch({
      pdsByDid: { [DID]: PDS },
      revByDid: { [DID]: 'rev-1' },
      records: {
        [EVENT_COLLECTION]: [
          {
            rkey: 'kept',
            value: { name: 'Kept', createdAt: future, startsAt: future },
          },
        ],
      },
    })
    const res = await backfillRepo(DID, {
      fetchFn,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
      eventCollections: [EVENT_COLLECTION],
      reconcileBudget: budget,
      loadEventUrisFn: async () =>
        new Map([
          [
            DID,
            [
              `at://${DID}/${EVENT_COLLECTION}/kept`,
              `at://${DID}/${EVENT_COLLECTION}/a`,
              `at://${DID}/${EVENT_COLLECTION}/b`,
            ],
          ],
        ]),
      deleteEventFn: async () => {
        throw new Error('delete failed')
      },
    })
    expect(res.removed).toBe(0)
    // Two were reserved, none spent.
    expect(budget.remaining).toBe(5)
  })

  it('the sweep entry point draws repo removals from one pool', async () => {
    // backfillDueRepos is where production gets its budget (it mints one when
    // the caller passes none — the cron's runBackfill does). What is
    // observable from outside is that it threads the pool down to each repo
    // rather than letting every repo draw on its own per-repo cap.
    const budget: ReconcileBudget = { remaining: 1 }
    const dids = ['did:plc:sweep1', 'did:plc:sweep2']
    const deleted: string[] = []
    const { fetchFn } = makeFetch({
      pdsByDid: Object.fromEntries(dids.map((d) => [d, PDS])),
      revByDid: Object.fromEntries(dids.map((d) => [d, 'rev-1'])),
      records: {
        [EVENT_COLLECTION]: [
          {
            rkey: 'kept',
            value: { name: 'Kept', createdAt: future, startsAt: future },
          },
        ],
      },
    })
    for (const d of dids) await addKnownRepo(d)
    const results = await backfillDueRepos({
      fetchFn,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
      nowMs: Date.now(),
      reconcileBudget: budget,
      getRepoStatesFn: async () => ({}),
      markRepoSyncedFn: async () => undefined,
      getRepoStateFn: async () => ({}),
      setRepoStateFn: async () => undefined,
      loadEventUrisFn: async (asked) =>
        new Map(
          asked.map((did) => [
            did,
            [
              `at://${did}/${EVENT_COLLECTION}/kept`,
              `at://${did}/${EVENT_COLLECTION}/unlisted`,
            ],
          ]),
        ),
      deleteEventFn: async (uri: string) => {
        deleted.push(uri)
      },
    })
    expect(results.length).toBeGreaterThanOrEqual(2)
    // One pool of 1 across the whole sweep, not one per repo.
    expect(deleted).toHaveLength(1)
    expect(budget.remaining).toBe(0)
  })
})
