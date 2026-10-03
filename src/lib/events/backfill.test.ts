import { beforeEach, describe, expect, it } from 'vitest'
import {
  backfillRepo,
  backfillRepos,
  listAllRecords,
  resolveDid,
  resolvePds,
} from './backfill'
import type { FetchLike } from './backfill'
import { loadAllEvents } from './store'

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
    return jsonRes({}, false, 404)
  }
  return { fetchFn, calls }
}

beforeEach(() => {
  delete (globalThis as Record<string, unknown>)[
    '__venue_events_memory_store__'
  ]
})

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
    const recs = await listAllRecords(
      PDS,
      DID,
      'community.lexicon.calendar.event',
      fetchFn,
    )
    expect(recs.map((r) => r.uri.split('/').pop())).toEqual(['a', 'b'])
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
    })

    expect(res).toMatchObject({ did: DID, events: 1, extras: 1 })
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

  it('reports an error and stores nothing when the DID cannot resolve a PDS', async () => {
    const { fetchFn } = makeFetch({})
    const res = await backfillRepo(DID, {
      fetchFn,
      plcDirectoryUrl: PLC,
      appViewUrl: APPVIEW,
    })
    expect(res.error).toBe('unresolved-pds')
    expect(res.events).toBe(0)
    expect(await loadAllEvents()).toHaveLength(0)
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
