import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeRedis } from '#/test/fake-redis'
import type * as StoreModule from './store'
import type { VenueEvent } from './types'

const EVENT_URI = 'at://did:plc:test/community.lexicon.calendar.event/rk1'
const EVENT_TARGET = { did: 'did:plc:test', rkey: 'rk1' }
const EVENT_KEY = `venue:v1:event:${EVENT_URI}`
const KALI = { name: 'Kali Malone', order: 0 }

function makeEvent(overrides: Partial<VenueEvent> = {}): VenueEvent {
  return {
    uri: EVENT_URI,
    did: 'did:plc:test',
    rkey: 'rk1',
    name: 'Event',
    createdAt: '2026-08-01T00:00:00.000Z',
    locations: [],
    uris: [],
    tags: [],
    source: 'atproto',
    ...overrides,
  }
}

let store: typeof StoreModule
let fake: FakeRedis

beforeEach(async () => {
  vi.resetModules()
  // Envs do not auto-restore between tests, and several cases below stub
  // REDIS_MAX_INDEXED down to 1 — without this, that cap leaks into every
  // later test and silently evicts their fixtures.
  vi.unstubAllEnvs()
  vi.stubEnv('REDIS_URL', 'redis://fake')
  fake = new FakeRedis()
  const g = globalThis as Record<string, unknown>
  delete g['__venue_events_memory_store__']
  g['__venue_events_redis_client__'] = Promise.resolve(fake)
  // Import after env + client injection so the module binds to the fake client.
  store = await import('./store')
  // Stand the one-time text-index migration down by default: it clears the
  // whole prefix index on its first sweep, which would wipe the fixtures most
  // trim cases here assert on. Both stamps, so neither the clearing pass nor
  // rebuildFeedIndex's refill leg fires. The migration's own block un-stamps
  // them to exercise it.
  await store.setMeta('textIndexCleared', '2')
  await store.setMeta('textIndexVersion', '2')
})

describe('extras sidecar merge (redis path)', () => {
  it('joins artists whether extras land before or after the event', async () => {
    await store.upsertEvent(makeEvent())
    await store.upsertExtras(EVENT_TARGET, [KALI])
    let events = await store.loadAllEvents()
    expect(events[0].artists).toEqual([KALI])

    await store.deleteEvent(EVENT_URI)
    await store.upsertExtras(EVENT_TARGET, [KALI])
    await store.upsertEvent(makeEvent())
    events = await store.loadAllEvents()
    expect(events[0].artists).toEqual([KALI])
  })

  it('never denormalizes artists into the stored event record', async () => {
    await store.upsertEvent(makeEvent())
    await store.upsertExtras(EVENT_TARGET, [KALI])
    // The event record on disk stays pure — artists only exist in the sidecar
    // and are recombined at read time. This is what makes the two write paths
    // race-free.
    const raw = fake.rawGet(EVENT_KEY)
    expect(raw).not.toBeNull()
    expect(JSON.parse(raw as string).artists).toBeUndefined()

    const events = await store.loadAllEvents()
    expect(events[0].artists).toEqual([KALI])
  })

  it('keeps artists when event and extras are written concurrently', async () => {
    // Regression: the old write-time merge did a read-modify-write on the event
    // key from both upsertEvent and upsertExtras, so interleaved replay writes
    // dropped the sidecar. Disjoint keys make either interleaving safe.
    await Promise.all([
      store.upsertEvent(makeEvent()),
      store.upsertExtras(EVENT_TARGET, [KALI]),
    ])
    let events = await store.loadAllEvents()
    expect(events[0].artists).toEqual([KALI])

    await store.deleteEvent(EVENT_URI)
    await Promise.all([
      store.upsertExtras(EVENT_TARGET, [KALI]),
      store.upsertEvent(makeEvent()),
    ])
    events = await store.loadAllEvents()
    expect(events[0].artists).toEqual([KALI])
  })

  it('re-upserting the event preserves the sidecar artists', async () => {
    await store.upsertEvent(makeEvent())
    await store.upsertExtras(EVENT_TARGET, [KALI])
    await store.upsertEvent(makeEvent({ name: 'Renamed' }))
    const events = await store.loadAllEvents()
    expect(events[0].name).toBe('Renamed')
    expect(events[0].artists).toEqual([KALI])
  })

  it('deleting extras drops artists but keeps the event', async () => {
    await store.upsertEvent(makeEvent())
    await store.upsertExtras(EVENT_TARGET, [KALI])
    await store.deleteExtras(EVENT_TARGET)
    const events = await store.loadAllEvents()
    expect(events).toHaveLength(1)
    expect(events[0].artists).toBeUndefined()
  })

  it('deleting the event clears its stashed extras', async () => {
    await store.upsertEvent(makeEvent())
    await store.upsertExtras(EVENT_TARGET, [KALI])
    await store.deleteEvent(EVENT_URI)
    await store.upsertEvent(makeEvent())
    const events = await store.loadAllEvents()
    expect(events[0].artists).toBeUndefined()
  })

  it('joins artists on tag-filtered loads too', async () => {
    await store.upsertEvent(makeEvent({ tags: ['drone'] }))
    await store.upsertExtras(EVENT_TARGET, [KALI])
    const events = await store.loadEventsByTag('drone')
    expect(events).toHaveLength(1)
    expect(events[0].artists).toEqual([KALI])
  })

  it('joins extras to an event in any collection via (did, rkey)', async () => {
    // The sidecar record carries no collection, so its key must not either
    // (VEN-847): one write serves whichever collection the event lands in.
    await store.upsertExtras(EVENT_TARGET, [KALI])
    await store.upsertEvent(
      makeEvent({
        uri: 'at://did:plc:test/events.smokesignal.calendar.event/rk1',
      }),
    )
    const events = await store.loadAllEvents()
    expect(events[0].artists).toEqual([KALI])
  })

  it('keeps the shared extras while a same-(did, rkey) twin survives', async () => {
    // Two collections, one rkey, one sidecar. Deleting one twin must not
    // strip the other's artists — the rev-skip means no sweep would rewrite
    // them until the repo next publishes.
    const twinUri = 'at://did:plc:test/events.smokesignal.calendar.event/rk1'
    await store.upsertEvent(makeEvent())
    await store.upsertEvent(makeEvent({ uri: twinUri }))
    await store.upsertExtras(EVENT_TARGET, [KALI])
    await store.deleteEvent(twinUri)
    const events = await store.loadAllEvents()
    expect(events).toHaveLength(1)
    expect(events[0].artists).toEqual([KALI])
    // The last twin leaving takes the key with it.
    await store.deleteEvent(EVENT_URI)
    expect(fake.rawGet('venue:v1:extras:did:plc:test/rk1')).toBeNull()
  })

  it('keeps the shared extras when the surviving twin’s collection is de-configured', async () => {
    // Narrowing JETSTREAM_COLLECTIONS must not blind the twin probe to an
    // event that is still indexed under a default collection — deleting the
    // other twin would strip its artists with no heal path (rev-skip).
    const twinUri = 'at://did:plc:test/events.smokesignal.calendar.event/rk1'
    await store.upsertEvent(makeEvent())
    await store.upsertEvent(makeEvent({ uri: twinUri }))
    await store.upsertExtras(EVENT_TARGET, [KALI])
    vi.stubEnv('JETSTREAM_COLLECTIONS', 'community.lexicon.calendar.event')
    try {
      await store.deleteEvent(EVENT_URI)
      expect(fake.rawGet('venue:v1:extras:did:plc:test/rk1')).toBe(
        JSON.stringify([KALI]),
      )
    } finally {
      vi.unstubAllEnvs()
    }
  })

  describe('legacy extras key migration (VEN-847)', () => {
    const LEGACY_KEY = `venue:v1:extras:${EVENT_URI}`
    const ORPHAN_KEY =
      'venue:v1:extras:at://did:plc:test/events.smokesignal.calendar.event/rk1'
    const NEW_KEY = 'venue:v1:extras:did:plc:test/rk1'
    const STALE = { name: 'Stale', order: 0 }

    it('moves the indexed URI’s key to the (did, rkey) home and reclaims orphans', async () => {
      await store.upsertEvent(makeEvent())
      await fake.set(LEGACY_KEY, JSON.stringify([KALI]))
      // Fan-out orphan on the non-indexed collection with a stale lineup —
      // it must be reclaimed, not win the home via scan order.
      await fake.set(ORPHAN_KEY, JSON.stringify([STALE]))
      const moved = await store.migrateExtrasKeys()
      expect(moved).toBe(1)
      expect(fake.rawGet(LEGACY_KEY)).toBeNull()
      expect(fake.rawGet(ORPHAN_KEY)).toBeNull()
      expect(fake.rawGet(NEW_KEY)).toBe(JSON.stringify([KALI]))
      const events = await store.loadAllEvents()
      expect(events[0].artists).toEqual([KALI])
    })

    it('does not resurrect a publisher-deleted sidecar from its orphan copy', async () => {
      // The publisher emptied the sidecar: the old backfill deleted the
      // narrowed real key, only the fan-out orphan is left behind.
      await store.upsertEvent(makeEvent())
      await fake.set(ORPHAN_KEY, JSON.stringify([STALE]))
      expect(await store.migrateExtrasKeys()).toBe(0)
      expect(fake.rawGet(ORPHAN_KEY)).toBeNull()
      expect(fake.rawGet(NEW_KEY)).toBeNull()
      const events = await store.loadAllEvents()
      expect(events[0].artists).toBeUndefined()
    })

    it('reclaims legacy fan-out keys on a pre-migration sidecar delete', async () => {
      // A sidecar delete replayed before the migration has swept must take
      // the legacy copies with it: a retried migration would otherwise
      // NX-promote them, resurrecting artists the publisher deleted.
      await store.upsertEvent(makeEvent())
      await fake.set(LEGACY_KEY, JSON.stringify([KALI]))
      await fake.set(ORPHAN_KEY, JSON.stringify([STALE]))
      // Narrowed config must not blind the reclaim to the de-configured
      // collection's fan-out copy — the migration's indexed check can still
      // promote it off a surviving twin.
      vi.stubEnv('JETSTREAM_COLLECTIONS', 'community.lexicon.calendar.event')
      try {
        await store.deleteExtras(EVENT_TARGET)
      } finally {
        vi.unstubAllEnvs()
      }
      expect(fake.rawGet(LEGACY_KEY)).toBeNull()
      expect(fake.rawGet(ORPHAN_KEY)).toBeNull()
      expect(await store.migrateExtrasKeys()).toBe(0)
      expect(fake.rawGet(NEW_KEY)).toBeNull()
    })

    it('keeps a post-deploy write over the legacy copy and stamps itself done', async () => {
      await store.upsertEvent(makeEvent())
      await store.upsertExtras(EVENT_TARGET, [KALI])
      await fake.set(LEGACY_KEY, JSON.stringify([STALE]))
      expect(await store.migrateExtrasKeys()).toBe(0)
      expect(fake.rawGet(LEGACY_KEY)).toBeNull()
      expect(fake.rawGet(NEW_KEY)).toBe(JSON.stringify([KALI]))
      // Stamped: a second run does not scan again.
      await fake.set(LEGACY_KEY, JSON.stringify([KALI]))
      expect(await store.migrateExtrasKeys()).toBe(0)
      expect(fake.rawGet(LEGACY_KEY)).not.toBeNull()
    })

    // The facet walk reads sidecars for their artists (VEN-863). A walk that
    // ran while the sidecars were still at their legacy keys found none,
    // wrote no credits, and marked itself complete — so a migration that
    // lands afterwards has to send it back over the store.
    it('reopens the facet index for the artists it just made findable', async () => {
      await store.upsertEvent(makeEvent())
      await store.rebuildFeedIndex()
      expect(await store.getMeta('facet-index')).toBe('v1')
      await fake.set(LEGACY_KEY, JSON.stringify([KALI]))
      expect(await store.migrateExtrasKeys()).toBe(1)
      expect(await store.getMeta('facet-index')).toBeNull()
      // And the re-walk picks the credit up.
      await store.rebuildFeedIndex()
      expect(await fake.sMembers('venue:v1:artist:kali malone')).toEqual([
        EVENT_URI,
      ])
    })
  })
})

describe('legacy payloads and point lookups (redis path)', () => {
  it('tolerates stored events that predate the tags field', async () => {
    const legacy = makeEvent() as Partial<VenueEvent>
    delete legacy.tags
    await fake.set(EVENT_KEY, JSON.stringify(legacy))
    await fake.zAdd('venue:v1:events:by-start', {
      score: 1,
      value: EVENT_URI,
    })

    // Update and delete both read the existing payload back; neither may
    // throw on the missing array.
    await expect(
      store.upsertEvent(makeEvent({ tags: ['drone'] })),
    ).resolves.toBeUndefined()
    await expect(store.deleteEvent(EVENT_URI)).resolves.toBeUndefined()
  })

  it('counts events without loading them', async () => {
    expect(await store.countEvents()).toBe(0)
    await store.upsertEvent(makeEvent())
    expect(await store.countEvents()).toBe(1)
  })

  it('loads a single event by candidate URIs with extras joined', async () => {
    await store.upsertEvent(makeEvent())
    await store.upsertExtras(EVENT_TARGET, [KALI])
    const miss = 'at://did:plc:test/events.smokesignal.calendar.event/rk1'
    const found = await store.loadEventByUris([miss, EVENT_URI])
    expect(found?.uri).toBe(EVENT_URI)
    expect(found?.artists).toEqual([KALI])
    expect(await store.loadEventByUris([miss])).toBeNull()
  })
})

describe('known repos and sync stamps (redis path)', () => {
  it('round-trips repo sync times through the hash', async () => {
    await store.markRepoSynced('did:plc:a', 1111)
    await store.markRepoSynced('did:plc:b', 2222)
    expect(await store.getRepoSyncTimes()).toEqual({
      'did:plc:a': 1111,
      'did:plc:b': 2222,
    })
  })

  it('addKnownRepos registers a batch in one variadic SADD', async () => {
    await store.addKnownRepos(['did:plc:a', 'did:plc:b', ' ', 'did:plc:a'])
    expect((await store.getKnownRepos()).sort()).toEqual([
      'did:plc:a',
      'did:plc:b',
    ])
  })
})

describe('per-did event lookup (redis path)', () => {
  it('narrows by uri prefix without loading other repos', async () => {
    await store.upsertEvent(makeEvent())
    await store.upsertEvent(
      makeEvent({
        uri: 'at://did:plc:other/community.lexicon.calendar.event/rk2',
        did: 'did:plc:other',
        rkey: 'rk2',
        name: 'Other venue',
      }),
    )
    await store.upsertExtras(EVENT_TARGET, [KALI])
    const events = await store.loadEventsByDid('did:plc:test')
    expect(events.map((e) => e.uri)).toEqual([EVENT_URI])
    // Extras join still applies on the narrowed path.
    expect(events[0].artists).toEqual([KALI])
    expect(await store.loadEventsByDid('did:plc:nobody')).toEqual([])
    expect(await store.loadEventsByDid('  ')).toEqual([])
  })
})

describe('venue presence mirror (redis path)', () => {
  it('writes, reads, and deletes the per-did hash field', async () => {
    await store.setVenuePresence('did:plc:test', '{"name":"OHM"}')
    expect(await store.getVenuePresence('did:plc:test')).toBe('{"name":"OHM"}')
    await store.deleteVenuePresence('did:plc:test')
    expect(await store.getVenuePresence('did:plc:test')).toBeNull()
  })
})

describe('upsertEvents batching (VEN-835)', () => {
  function eventAt(
    rkey: string,
    overrides: Partial<VenueEvent> = {},
  ): VenueEvent {
    return makeEvent({
      uri: `at://did:plc:test/community.lexicon.calendar.event/${rkey}`,
      rkey,
      name: `Event ${rkey}`,
      ...overrides,
    })
  }

  it('writes a batch in a fixed number of round trips, not one per record', async () => {
    const mGet = vi.spyOn(fake, 'mGet')
    const multi = vi.spyOn(fake, 'multi')
    await store.upsertEvents([
      eventAt('a', { tags: ['techno'] }),
      eventAt('b'),
      eventAt('c'),
    ])
    // Two MGETs — the previous payloads and the extras sidecars, issued
    // together so they cost one round trip (VEN-863 needs the sidecars to
    // keep the artist index whole whichever commit lands first) — and one
    // pipeline. What matters is that all three are per *batch*, not per
    // record.
    expect(mGet).toHaveBeenCalledTimes(2)
    expect(multi).toHaveBeenCalledTimes(1)
    const events = await store.loadAllEvents()
    expect(events.map((e) => e.rkey).sort()).toEqual(['a', 'b', 'c'])
  })

  it('diffs tag and text indexes against the pre-batch payload', async () => {
    await store.upsertEvents([eventAt('a', { tags: ['techno'] })])
    await store.upsertEvents([eventAt('a', { tags: ['ambient'] })])
    const byOldTag = await store.loadEventsByTag('techno')
    expect(byOldTag).toHaveLength(0)
    const byNewTag = await store.loadEventsByTag('ambient')
    expect(byNewTag.map((e) => e.rkey)).toEqual(['a'])
  })

  it('last write wins when a batch repeats a URI', async () => {
    await store.upsertEvents([
      eventAt('a', { name: 'First' }),
      eventAt('a', { name: 'Second' }),
    ])
    const events = await store.loadAllEvents()
    expect(events).toHaveLength(1)
    expect(events[0].name).toBe('Second')
  })

  it('chunks oversized batches so one pipeline stays bounded', async () => {
    const mGet = vi.spyOn(fake, 'mGet')
    const multi = vi.spyOn(fake, 'multi')
    const batch = Array.from({ length: 150 }, (_, i) => eventAt(`rk${i}`))
    await store.upsertEvents(batch)
    // Two MGETs + one MULTI per chunk of UPSERT_CHUNK (50), not per record.
    expect(mGet).toHaveBeenCalledTimes(6)
    expect(multi).toHaveBeenCalledTimes(3)
    expect(await store.countEvents()).toBe(150)
  })

  it('queues one variadic command per index key, not one per record', async () => {
    // Events from one repo share most text prefixes; without per-key
    // aggregation a chunk of description-heavy events queues one command per
    // record × prefix — easily six figures in a single MULTI.
    const sAdd = vi.fn()
    const zAdd = vi.fn()
    vi.spyOn(fake, 'multi').mockReturnValue({
      set: () => undefined,
      del: () => undefined,
      sAdd,
      sRem: () => undefined,
      zAdd,
      zRem: () => undefined,
      zRemRangeByRank: () => undefined,
      exec: async () => [],
    } as unknown as ReturnType<typeof fake.multi>)
    await store.upsertEvents([
      eventAt('a', { tags: ['techno'], name: 'Techno Night' }),
      eventAt('b', { tags: ['techno'], name: 'Techno Night' }),
      eventAt('c', { tags: ['techno'], name: 'Techno Night' }),
    ])
    // One zAdd for the whole chunk's retention entries, one for its feed-order
    // entries — never one per record.
    expect(zAdd).toHaveBeenCalledTimes(2)
    const zAddFor = (suffix: string) =>
      zAdd.mock.calls.find((c: unknown[]) => (c[0] as string).endsWith(suffix))
    expect(zAddFor(':events:by-start')?.[1]).toHaveLength(3)
    expect(zAddFor(':events:by-start-instant:v1')?.[1]).toHaveLength(3)
    // Three events sharing a tag and a title: every sAdd key is distinct, and
    // the shared ones carry all three URIs in one call.
    const keys = sAdd.mock.calls.map((c: unknown[]) => c[0] as string)
    expect(new Set(keys).size).toBe(keys.length)
    const tagCall = sAdd.mock.calls.find((c: unknown[]) =>
      (c[0] as string).includes(':tag:techno'),
    )
    expect(tagCall?.[1]).toHaveLength(3)
  })

  it('re-asserts tag membership on every upsert so a lost tag set heals', async () => {
    // loadEventsByTag has no full-scan fallback (unlike searchEventsByText),
    // so a tag set lost to eviction that a re-upsert declined to repair would
    // leave that tag's view permanently short an event.
    await store.upsertEvents([eventAt('a', { tags: ['techno'] })])
    await fake.del('venue:v1:tag:techno')
    expect(await store.loadEventsByTag('techno')).toHaveLength(0)
    await store.upsertEvents([eventAt('a', { tags: ['techno'] })])
    expect((await store.loadEventsByTag('techno')).map((e) => e.rkey)).toEqual([
      'a',
    ])
  })

  it('clears the retagged URI from its old tag set in a single batch', async () => {
    // Removals and additions are aggregated separately, so the pipeline must
    // still order them removals-first for a URI that moves between keys.
    await store.upsertEvents([eventAt('a', { tags: ['techno'] })])
    await store.upsertEvents([
      eventAt('a', { tags: ['ambient'] }),
      eventAt('b', { tags: ['techno'] }),
    ])
    expect((await store.loadEventsByTag('techno')).map((e) => e.rkey)).toEqual([
      'b',
    ])
    expect((await store.loadEventsByTag('ambient')).map((e) => e.rkey)).toEqual(
      ['a'],
    )
  })
})

describe('repo state cache (redis path)', () => {
  it('round-trips pds, pdsAt and rev and returns {} for unknown repos', async () => {
    expect(await store.getRepoState('did:plc:test')).toEqual({})
    await store.setRepoState('did:plc:test', {
      pds: 'https://pds.example.com',
      pdsAt: 1_700_000_000_000,
      rev: 'rev-1',
    })
    expect(await store.getRepoState('did:plc:test')).toEqual({
      pds: 'https://pds.example.com',
      pdsAt: 1_700_000_000_000,
      rev: 'rev-1',
    })
  })

  it('drops a non-numeric pdsAt instead of caching it', async () => {
    await fake.hSet(
      'venue:v1:repo-state',
      'did:plc:test',
      JSON.stringify({ pds: 'https://pds.example.com', pdsAt: 'soon' }),
    )
    expect(await store.getRepoState('did:plc:test')).toEqual({
      pds: 'https://pds.example.com',
    })
  })

  it('bulk-reads the requested repo states in one HMGET', async () => {
    await store.setRepoState('did:plc:a', { pds: 'https://a.example' })
    await store.setRepoState('did:plc:b', { pds: 'https://b.example' })
    const hmGet = vi.spyOn(fake, 'hmGet')
    const hGet = vi.spyOn(fake, 'hGet')
    const hGetAll = vi.spyOn(fake, 'hGetAll')
    expect(
      await store.getRepoStates(['did:plc:a', 'did:plc:b', 'did:plc:a']),
    ).toEqual({
      'did:plc:a': { pds: 'https://a.example' },
      'did:plc:b': { pds: 'https://b.example' },
    })
    expect(hmGet).toHaveBeenCalledTimes(1)
    // Deduped, and never the whole hash — it grows with network discovery.
    expect(hmGet.mock.calls[0][1]).toEqual(['did:plc:a', 'did:plc:b'])
    expect(hGet).not.toHaveBeenCalled()
    expect(hGetAll).not.toHaveBeenCalled()
  })

  it('omits unknown repos and reads nothing for an empty request', async () => {
    const hmGet = vi.spyOn(fake, 'hmGet')
    expect(await store.getRepoStates([])).toEqual({})
    expect(await store.getRepoStates(['  '])).toEqual({})
    expect(hmGet).not.toHaveBeenCalled()
    await store.setRepoState('did:plc:a', { pds: 'https://a.example' })
    expect(await store.getRepoStates(['did:plc:a', 'did:plc:gone'])).toEqual({
      'did:plc:a': { pds: 'https://a.example' },
    })
  })
})

describe('trimStore capacity eviction (VEN-835)', () => {
  it('drops the evicted repos cached revs along with their events', async () => {
    // The rev-skip's invariant is "a matching rev means the index already
    // holds everything that walk saw". Capacity eviction (unlike age
    // eviction) drops events a re-walk would re-ingest, so it just broke
    // that invariant for the evicted repos.
    vi.resetModules()
    vi.stubEnv('REDIS_MAX_INDEXED', '1')
    const scoped = await import('./store')
    const soon = new Date(Date.now() + 86_400_000).toISOString()
    const later = new Date(Date.now() + 2 * 86_400_000).toISOString()
    // With no past events to give up, the furthest-future one goes (VEN-971).
    const evicted = makeEvent({
      uri: 'at://did:plc:old/community.lexicon.calendar.event/rk1',
      did: 'did:plc:old',
      startsAt: later,
    })
    const kept = makeEvent({
      uri: 'at://did:plc:new/community.lexicon.calendar.event/rk1',
      did: 'did:plc:new',
      startsAt: soon,
    })
    await scoped.upsertEvents([evicted, kept])
    await scoped.setRepoState('did:plc:old', {
      pds: 'https://a',
      pdsAt: 1_700_000_000_000,
      rev: 'rev-1',
    })
    await scoped.setRepoState('did:plc:new', { pds: 'https://b', rev: 'rev-2' })

    await scoped.trimStore()

    expect(await scoped.countEvents()).toBe(1)
    // Only the rev goes: nothing about a capacity eviction says the repo
    // moved, and re-resolving it would cost a PLC round trip per sweep.
    expect(await scoped.getRepoState('did:plc:old')).toEqual({
      pds: 'https://a',
      pdsAt: 1_700_000_000_000,
    })
    // The surviving repo keeps its rev — nothing of its was dropped.
    expect(await scoped.getRepoState('did:plc:new')).toEqual({
      pds: 'https://b',
      rev: 'rev-2',
    })
  })
})

describe('ingest lease (redis path)', () => {
  it('grants the lease once and refuses it while held', async () => {
    expect(await store.acquireIngestLease(60_000)).toBe('acquired')
    expect(await store.acquireIngestLease(60_000)).toBe('held')
  })

  it('reports a store failure as error, never as held', async () => {
    // Treating a failed write (maxmemory, read-only replica, MISCONF) as a
    // live lease would make the cron stand down silently and forever.
    vi.spyOn(fake, 'set').mockRejectedValue(new Error('MISCONF'))
    expect(await store.acquireIngestLease(60_000)).toBe('error')
  })

  it('sets the lease with an expiry so a killed holder cannot wedge ingestion', async () => {
    const set = vi.spyOn(fake, 'set')
    await store.acquireIngestLease(1_234)
    expect(set.mock.calls[0][2]).toEqual({
      condition: 'NX',
      expiration: { type: 'PX', value: 1_234 },
    })
  })
})

describe('ingest lease probe (redis path)', () => {
  it('reports whether a lease is held without taking it', async () => {
    expect(await store.isIngestLeaseHeld()).toBe(false)
    await store.acquireIngestLease(60_000)
    expect(await store.isIngestLeaseHeld()).toBe(true)
    // The probe is read-only, so the holder keeps it.
    expect(await store.isIngestLeaseHeld()).toBe(true)
    expect(await store.acquireIngestLease(60_000)).toBe('held')
  })
})

describe('ingest lease release (redis path)', () => {
  it('frees the lease so the next run does not wait out the TTL', async () => {
    expect(await store.acquireIngestLease(300_000)).toBe('acquired')
    await store.releaseIngestLease()
    expect(await store.isIngestLeaseHeld()).toBe(false)
    expect(await store.acquireIngestLease(300_000)).toBe('acquired')
  })
})

describe('legacy event-activity cleanup (VEN-869)', () => {
  const LEGACY_ACTIVITY_KEY = 'venue:v1:activity'

  it('reclaims the stranded zset once and stamps itself done', async () => {
    await fake.zAdd(LEGACY_ACTIVITY_KEY, { score: 1, value: 'old-news' })
    await store.trimStore()
    expect(await fake.zRange(LEGACY_ACTIVITY_KEY, 0, -1)).toEqual([])
    expect(await store.getMeta('eventActivityRemoved')).toBe('1')
    // Stamped: a later sweep leaves a (hypothetical) same-named key alone.
    await fake.zAdd(LEGACY_ACTIVITY_KEY, { score: 2, value: 'unrelated' })
    await store.trimStore()
    expect(await fake.zRange(LEGACY_ACTIVITY_KEY, 0, -1)).toEqual(['unrelated'])
  })
})

describe('trimStore under a write-refusing store (redis OOM)', () => {
  it('still deletes aged events when the rescore write is refused', async () => {
    // A redis at maxmemory rejects writes (ZADD) but still accepts deletes.
    // The age pass rescores stale-scored survivors and drops the rest — the
    // deletes must land before the rescore, or the one leg able to free
    // memory fails exactly when the store is full.
    const past = new Date(Date.now() - 120 * 86_400_000).toISOString()
    const future = new Date(Date.now() + 86_400_000).toISOString()
    const aged = makeEvent({
      uri: 'at://did:plc:old/community.lexicon.calendar.event/aged',
      did: 'did:plc:old',
      rkey: 'aged',
      startsAt: past,
    })
    const kept = makeEvent({
      uri: 'at://did:plc:new/community.lexicon.calendar.event/kept',
      did: 'did:plc:new',
      rkey: 'kept',
      startsAt: future,
    })
    await store.upsertEvents([aged, kept])
    // Simulate a pre-scoring-change member: the stored zset score lags the
    // record, putting `kept` in the aged candidate set as a rescore survivor.
    fake.zAddSync('venue:v1:events:by-start', {
      score: Date.parse(past),
      value: kept.uri,
    })
    vi.spyOn(fake, 'zAddSync').mockImplementation(() => {
      throw new Error("OOM command not allowed when used memory > 'maxmemory'")
    })
    // The rescore failure still propagates (the trim leg is reported failed
    // and retried next run)…
    await expect(store.trimStore()).rejects.toThrow('OOM')
    // …but the aged event was deleted before the refused write…
    expect(fake.rawGet(`venue:v1:event:${aged.uri}`)).toBeNull()
    // …and the in-horizon survivor's payload is untouched.
    expect(fake.rawGet(`venue:v1:event:${kept.uri}`)).not.toBeNull()
  })
})

describe('trimStore capacity pass under a write-refusing store', () => {
  it('still evicts at capacity and clears revs when hSet is refused', async () => {
    // Over MAX_INDEXED and at maxmemory at once — the production OOM shape.
    // The capacity deletes are the trim's biggest memory-freeing leg and must
    // run even though the aged-pass rescore and the rev-clear hSet both fail;
    // the rev-clear falls back to dropping the whole cached state (hDel is
    // delete-only, so it lands), because members already evicted from the
    // index can never be recomputed — a surviving rev would claim coverage
    // of events this trim just dropped, permanently.
    vi.resetModules()
    vi.stubEnv('REDIS_MAX_INDEXED', '1')
    const scoped = await import('./store')
    const soon = new Date(Date.now() + 86_400_000).toISOString()
    const later = new Date(Date.now() + 2 * 86_400_000).toISOString()
    const evicted = makeEvent({
      uri: 'at://did:plc:old/community.lexicon.calendar.event/rk1',
      did: 'did:plc:old',
      rkey: 'rk1',
      startsAt: later,
    })
    const kept = makeEvent({
      uri: 'at://did:plc:new/community.lexicon.calendar.event/rk1',
      did: 'did:plc:new',
      rkey: 'rk1',
      startsAt: soon,
    })
    await scoped.upsertEvents([evicted, kept])
    await scoped.setRepoState('did:plc:old', { pds: 'https://a', rev: 'rev-1' })
    const oom = () => {
      throw new Error("OOM command not allowed when used memory > 'maxmemory'")
    }
    vi.spyOn(fake, 'hSet').mockImplementation(oom)
    vi.spyOn(fake, 'zAddSync').mockImplementation(oom)

    await expect(scoped.trimStore()).rejects.toThrow('OOM')

    // Capacity eviction landed despite the refused writes…
    expect(await scoped.countEvents()).toBe(1)
    // …and the evicted repo's state fell back to a full hDel: no lying rev.
    expect(await scoped.getRepoState('did:plc:old')).toEqual({})
  })

  it('does not abort the trim when the one-shot legacy stamp is refused', async () => {
    // cleanupLegacyActivity is trimStore's first awaited call and its stamp
    // is a write: on a fresh keyspace at maxmemory it used to throw before
    // any delete pass ran, making the self-heal inert exactly when needed.
    vi.spyOn(fake, 'hSet').mockImplementation(() => {
      throw new Error("OOM command not allowed when used memory > 'maxmemory'")
    })
    await expect(store.trimStore()).resolves.toBeUndefined()
    // The stamp stayed unset, so a later (healthy) sweep retries it.
    expect(await store.getMeta('eventActivityRemoved')).toBeNull()
  })
})

describe('trimStore refused-rescore survivors (capacity interaction)', () => {
  it('spares rescore survivors from capacity eviction when the rescore is refused', async () => {
    // A survivor whose ZADD was refused keeps its stale score and would sort
    // into the capacity pass's lowest-score slice — evicting it would delete
    // a live, in-horizon event. Under-eviction is the safe side; the next
    // healthy trim re-scores it into place.
    vi.resetModules()
    vi.stubEnv('REDIS_MAX_INDEXED', '1')
    const scoped = await import('./store')
    const past = new Date(Date.now() - 120 * 86_400_000).toISOString()
    const future = new Date(Date.now() + 86_400_000).toISOString()
    const survivor = makeEvent({
      uri: 'at://did:plc:fest/community.lexicon.calendar.event/rk1',
      did: 'did:plc:fest',
      rkey: 'rk1',
      startsAt: future,
    })
    const other = makeEvent({
      uri: 'at://did:plc:other/community.lexicon.calendar.event/rk1',
      did: 'did:plc:other',
      rkey: 'rk1',
      startsAt: future,
    })
    await scoped.upsertEvents([survivor, other])
    // Pre-scoring-change shape: the stored zset score lags the record.
    fake.zAddSync('venue:v1:events:by-start', {
      score: Date.parse(past),
      value: survivor.uri,
    })
    vi.spyOn(fake, 'zAddSync').mockImplementation(() => {
      throw new Error("OOM command not allowed when used memory > 'maxmemory'")
    })
    await expect(scoped.trimStore()).rejects.toThrow('OOM')
    // The live survivor was NOT capacity-evicted despite its stale score.
    expect(fake.rawGet(`venue:v1:event:${survivor.uri}`)).not.toBeNull()
    // `other` is: the store is over a cap of 1, and sparing the survivor
    // leaves it as the only candidate. The capacity pass has to still run
    // after the refused rescore deferred its error — it is the trim's largest
    // memory-freeing leg, and a full store is exactly when it is needed.
    expect(fake.rawGet(`venue:v1:event:${other.uri}`)).toBeNull()
  })
})

describe('text index version migration (VEN-971)', () => {
  // Narrowing eventPrefixes orphans every member it no longer writes: the
  // write diff and removeIndexed both recompute the "previous" set from the
  // current code, so nothing else can ever find them. In production those
  // orphans were the bulk of what filled redis to maxmemory.
  const STAMP = 'textIndexCleared'

  beforeEach(async () => {
    // Undo the outer stamps: this block is the one that exercises the
    // migration rather than standing it down.
    await fake.hDel('venue:v1:meta', STAMP)
    await fake.hDel('venue:v1:meta', 'textIndexVersion')
  })

  it('clears text-index keys written under the old definition and stamps the version', async () => {
    fake.sAddSync('venue:v1:text:zith', 'at://did:plc:test/c/rk1')
    fake.sAddSync('venue:v1:text:zithers', 'at://did:plc:test/c/rk1')
    expect(await store.getMeta(STAMP)).toBeNull()

    await store.trimStore()

    expect(fake.rawMembers('venue:v1:text:zith')).toBeNull()
    expect(fake.rawMembers('venue:v1:text:zithers')).toBeNull()
    expect(await store.getMeta(STAMP)).toBe('2')
  })

  it('leaves the index alone once the stamp matches', async () => {
    await store.setMeta(STAMP, '2')
    // Upcoming, so the age pass leaves it alone and the surviving prefixes
    // are the migration's restraint rather than a coincidence.
    const upcoming = makeEvent({
      name: 'Berlin',
      startsAt: new Date(Date.now() + 86_400_000).toISOString(),
    })
    await store.upsertEvent(upcoming)
    const unlink = vi.spyOn(fake, 'unlink')

    await store.trimStore()

    expect(unlink).not.toHaveBeenCalled()
    // The live event's own prefixes survive the sweep.
    expect(fake.rawMembers('venue:v1:text:berlin')).toEqual([upcoming.uri])
  })

  it('clears every page, not just the first', async () => {
    // The scan is cursor-paged; a migration that stopped after one page would
    // leave most of the orphaned index — and most of the memory — behind.
    for (let i = 0; i < 1200; i++) {
      fake.sAddSync(`venue:v1:text:tok${i}`, 'at://did:plc:test/c/rk1')
    }

    await store.trimStore()

    for (const i of [0, 499, 500, 1199]) {
      expect(fake.rawMembers(`venue:v1:text:tok${i}`)).toBeNull()
    }
  })

  it('still clears the index when the stamp is refused, and reports the failure', async () => {
    // Delete-only legs are exactly what has to work at maxmemory, so the
    // clear lands. The stamp failing is NOT benign though: the refill leg
    // waits on it, so a stamp that keeps failing leaves the index empty and
    // re-cleared every sweep. The trim has to surface that rather than
    // reporting a healthy sweep.
    fake.sAddSync('venue:v1:text:zith', 'at://did:plc:test/c/rk1')
    vi.spyOn(fake, 'hSet').mockImplementation(() => {
      throw new Error("OOM command not allowed when used memory > 'maxmemory'")
    })

    await expect(store.trimStore()).rejects.toThrow('OOM')

    expect(fake.rawMembers('venue:v1:text:zith')).toBeNull()
    expect(await store.getMeta(STAMP)).toBeNull()
  })
})

describe('text index rebuild leg (VEN-971)', () => {
  // The clearing pass only deletes. rebuildFeedIndex refills the index in
  // place, walking the order zset rather than forcing a network re-walk: that
  // also covers events whose repo can no longer be fetched but whose start
  // time keeps them in the store.
  const upcoming = () =>
    makeEvent({
      name: 'Berlin',
      startsAt: new Date(Date.now() + 86_400_000).toISOString(),
    })

  it('refills the prefix index for events already in the store', async () => {
    const event = upcoming()
    await store.upsertEvent(event)
    // The state the clearing pass leaves behind.
    await fake.unlink(['venue:v1:text:berlin', 'venue:v1:text:berl'])
    await fake.hDel('venue:v1:meta', 'textIndexVersion')

    await store.rebuildFeedIndex()

    expect(fake.rawMembers('venue:v1:text:berlin')).toEqual([event.uri])
    expect(await store.getMeta('textIndexVersion')).toBe('2')
  })

  it('waits for the clearing pass before refilling', async () => {
    // Otherwise the two take turns undoing each other: the rebuild writes
    // entries that the not-yet-stamped migration unlinks on the next trim.
    const event = upcoming()
    await store.upsertEvent(event)
    await fake.unlink(['venue:v1:text:berlin'])
    await fake.hDel('venue:v1:meta', 'textIndexVersion')
    await fake.hDel('venue:v1:meta', 'textIndexCleared')

    await store.rebuildFeedIndex()

    expect(fake.rawMembers('venue:v1:text:berlin')).toBeNull()
    expect(await store.getMeta('textIndexVersion')).toBeNull()
  })

  it('leaves the index alone once the rebuild is stamped', async () => {
    const event = upcoming()
    await store.upsertEvent(event)
    await fake.unlink(['venue:v1:text:berlin'])

    await store.rebuildFeedIndex()

    expect(fake.rawMembers('venue:v1:text:berlin')).toBeNull()
  })

  it('does not touch the repo caches', async () => {
    // The earlier design dropped them to force a re-walk. It cost a PLC
    // re-resolve per repo and still missed unreachable repos.
    await fake.hDel('venue:v1:meta', 'textIndexCleared')
    await store.setRepoState('did:plc:a', { pds: 'https://a', rev: 'rev-1' })
    await store.markRepoSynced('did:plc:a', Date.now())

    await store.trimStore()

    expect((await store.getRepoState('did:plc:a')).rev).toBe('rev-1')
    expect(await store.getRepoSyncTimes()).toHaveProperty('did:plc:a')
  })

  it('reports a migration failure without cancelling the passes behind it', async () => {
    // The clearing pass runs first because it frees the most memory; that
    // must not mean its failure skips every delete pass queued after it.
    await fake.hDel('venue:v1:meta', 'textIndexCleared')
    const stale = makeEvent({ startsAt: '2026-01-01T00:00:00.000Z' })
    await store.upsertEvent(stale)
    vi.spyOn(fake, 'scan').mockRejectedValue(new Error('scan failed'))

    await expect(store.trimStore()).rejects.toThrow('scan failed')

    // The age pass still ran and dropped the out-of-horizon event.
    expect(fake.rawGet(`venue:v1:event:${stale.uri}`)).toBeNull()
  })
})

describe('text index search fallback (VEN-971)', () => {
  it('still finds an event whose entries the index never held', async () => {
    // Three populations have no prefix entries: events older than the index,
    // every event mid-re-walk, and artists that live only in the extras
    // sidecar (eventPrefixes reads the record, which carries no artists for
    // atproto events). Gating the scan on any "index is complete" stamp loses
    // the third silently, so it is never gated.
    await store.upsertEvent(makeEvent({ name: 'Berlin Noise' }))
    await store.upsertExtras(EVENT_TARGET, [KALI])
    await fake.unlink(['venue:v1:text:berlin', 'venue:v1:text:berl'])

    expect(await store.searchEvents({ q: 'berlin' })).toHaveLength(1)
    // 'malone' is only ever in the sidecar — no code path indexes it.
    expect(await store.searchEvents({ q: 'malone' })).toHaveLength(1)
  })
})

describe('capacity eviction order (VEN-971)', () => {
  function at(did: string, offsetDays: number): VenueEvent {
    return makeEvent({
      uri: `at://${did}/community.lexicon.calendar.event/rk1`,
      did,
      startsAt: new Date(Date.now() + offsetDays * 86_400_000).toISOString(),
    })
  }

  it('gives up an already-past event before any upcoming one', async () => {
    // Inside the retention window, so the age pass leaves it to this pass.
    vi.resetModules()
    vi.stubEnv('REDIS_MAX_INDEXED', '2')
    const scoped = await import('./store')
    await scoped.upsertEvents([
      at('did:plc:past', -2),
      at('did:plc:soon', 1),
      at('did:plc:far', 30),
    ])

    await scoped.trimStore()

    const left = (await scoped.loadAllEvents()).map((e) => e.did)
    expect(left).not.toContain('did:plc:past')
    expect(left).toEqual(
      expect.arrayContaining(['did:plc:soon', 'did:plc:far']),
    )
  })

  it('gives up the furthest-future event before the soonest', async () => {
    // The old policy took the order zset's lowest slice, which evicted
    // exactly the events every feed page leads with and kept the distant ones.
    vi.resetModules()
    vi.stubEnv('REDIS_MAX_INDEXED', '2')
    const scoped = await import('./store')
    await scoped.upsertEvents([
      at('did:plc:soon', 1),
      at('did:plc:mid', 10),
      at('did:plc:far', 300),
    ])

    await scoped.trimStore()

    const left = (await scoped.loadAllEvents()).map((e) => e.did)
    expect(left).not.toContain('did:plc:far')
    expect(left).toEqual(
      expect.arrayContaining(['did:plc:soon', 'did:plc:mid']),
    )
  })
})
