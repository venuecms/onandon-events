import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeRedis } from '#/test/fake-redis'
import { TEST_EVENT_COLLECTION, makeTestEvent } from '#/test/event'
import { pgliteDb } from '#/test/pglite'
import { clearServingSeams, freshStore, seamRedis } from '#/test/store-seams'
import {
  EVENT_PREFIX,
  EXTRAS_PREFIX,
  KEY_PREFIX,
  ORDER_KEY,
  REPOS_KEY,
  VENUE_PRESENCE_KEY,
  extrasKey,
} from '#/lib/events/store-keys'
import { atUri } from '#/lib/events/parse'
import { runMigrations } from './migrations'
import { pgSetVenuePresence, pgUpsertEvents, pgUpsertExtras } from './writes'
import { dropEventKeyspace } from './drop'
import type * as StoreModule from '#/lib/events/store'
import type { DbClient } from './migrations'
import type { VenueEvent } from '#/lib/events/types'

// The cutover deletion (VEN-972 stage 5), exercised the same way the gate it
// wraps is: redis state written by the real store against the injected
// FakeRedis, pg state by the stage-2 SQL writers against a WASM Postgres.
// What these tests pin, beyond "it deletes": the drop refuses outright on an
// unsafe report, touches nothing in dry-run, and — when confirmed — removes
// exactly the audited event keyspace while the families that outlive the
// cutover (the known-repos set the backfill walk still reads, rsvp/post/
// activity user data, the rebuildable derived indexes) survive untouched.

let store: typeof StoreModule
let redis: FakeRedis
let lite: PGlite
let db: DbClient

const NOW = Date.parse('2026-11-01T12:00:00.000Z')
const DID = 'did:plc:drop'

beforeEach(async () => {
  store = await freshStore('redis')
  // After freshStore (it resets env stubs). DATABASE_URL cleared so the
  // store's dual-write pg leg stays off — pg is seeded directly through the
  // SQL writers against the PGlite the gate reads.
  vi.stubEnv('EVENT_MAX_AGE_DAYS', '30')
  vi.stubEnv('DATABASE_URL', '')
  redis = await seamRedis()
  lite = new PGlite()
  db = pgliteDb(lite)
  await runMigrations(db)
})

afterEach(async () => {
  await lite.close()
  vi.unstubAllEnvs()
  clearServingSeams()
})

function makeEvent(
  rkey: string,
  overrides: Partial<VenueEvent> = {},
): VenueEvent {
  return makeTestEvent(DID, rkey, {
    startsAt: '2026-11-05T20:00:00.000Z',
    ...overrides,
  })
}

function drop(confirm: boolean, force = false) {
  return dropEventKeyspace({ redis, db, nowMs: NOW, confirm, force })
}

// A matched event in both stores, a sidecar in both, presence in both, plus
// the keys that must survive: the known-repos set and a residual rsvp key.
async function seedSafeKeyspace(): Promise<VenueEvent> {
  const e = makeEvent('rk-1')
  await store.upsertEvents([e])
  await pgUpsertEvents(db, [e])
  await store.upsertExtras({ did: DID, rkey: 'rk-1' }, [
    { name: 'Kali Malone', order: 0 },
  ])
  await pgUpsertExtras(db, { did: DID, rkey: 'rk-1' }, [
    { name: 'Kali Malone', order: 0 },
  ])
  await store.setVenuePresence('did:plc:venue-a', '{"v":1}')
  await pgSetVenuePresence(db, 'did:plc:venue-a', '{"v":1}')
  await store.addKnownRepos([DID])
  await redis.set(`${KEY_PREFIX}:rsvp:${DID}:rk-1`, 'at://x/y/z')
  return e
}

describe('dropEventKeyspace', () => {
  it('refuses when the parity gate blocks, deleting nothing', async () => {
    const e = makeEvent('rk-gap')
    await store.upsertEvents([e])
    const outcome = await drop(true)
    expect(outcome.kind).toBe('refused')
    expect(outcome.report.safeToCutOver).toBe(false)
    expect(await redis.get(EVENT_PREFIX + e.uri)).not.toBeNull()
    expect(await redis.zCard(ORDER_KEY)).toBe(1)
  })

  it('force waives an unsafe gate when pg holds rows', async () => {
    // One matched pair keeps the wrong-database floor out of the way; the
    // extra redis-only event is the accepted loss the waiver drops anyway.
    const matched = await seedSafeKeyspace()
    const gap = makeEvent('rk-gap')
    await store.upsertEvents([gap])

    const dry = await drop(false, true)
    expect(dry.kind).toBe('dry-run')
    if (dry.kind !== 'dry-run') return
    expect(dry.report.safeToCutOver).toBe(false)
    expect(dry.plan.events).toBe(2)
    expect(await redis.get(EVENT_PREFIX + gap.uri)).not.toBeNull()

    const outcome = await drop(true, true)
    expect(outcome.kind).toBe('dropped')
    if (outcome.kind !== 'dropped') return
    expect(outcome.report.safeToCutOver).toBe(false)
    expect(await redis.get(EVENT_PREFIX + gap.uri)).toBeNull()
    expect(await redis.get(EVENT_PREFIX + matched.uri)).toBeNull()
    expect(await redis.zCard(ORDER_KEY)).toBe(0)
  })

  it('force still refuses against an empty events table — the wrong-database floor', async () => {
    // Everything redis-only, zero pg rows: indistinguishable from a
    // mis-pointed DATABASE_URL, so the waiver must not apply.
    const e = makeEvent('rk-gap')
    await store.upsertEvents([e])
    const outcome = await drop(true, true)
    expect(outcome.kind).toBe('refused')
    expect(await redis.get(EVENT_PREFIX + e.uri)).not.toBeNull()
    expect(await redis.zCard(ORDER_KEY)).toBe(1)
  })

  it('dry-run plans the audited keyspace without touching it', async () => {
    const e = await seedSafeKeyspace()
    const outcome = await drop(false)
    expect(outcome.kind).toBe('dry-run')
    if (outcome.kind !== 'dry-run') return
    expect(outcome.plan).toEqual({
      events: 1,
      extras: 1,
      orderMembers: 1,
      presenceFields: 1,
    })
    expect(await redis.get(EVENT_PREFIX + e.uri)).not.toBeNull()
    expect(await redis.get(extrasKey(DID, 'rk-1'))).not.toBeNull()
    expect(await redis.zCard(ORDER_KEY)).toBe(1)
    expect((await redis.hKeys(VENUE_PRESENCE_KEY)).length).toBe(1)
  })

  it('confirmed drop deletes exactly the audited keyspace', async () => {
    const e = await seedSafeKeyspace()
    // A legacy pre-VEN-847 uri-shaped sidecar whose pair pg mirrors: part of
    // the extras family, so the drop must take it too.
    const legacyUri = atUri(DID, TEST_EVENT_COLLECTION, 'rk-1')
    await redis.set(`${EXTRAS_PREFIX}${legacyUri}`, '[]')

    const outcome = await drop(true)
    expect(outcome.kind).toBe('dropped')
    if (outcome.kind !== 'dropped') return
    expect(outcome.plan.events).toBe(1)
    expect(outcome.plan.extras).toBe(2)
    expect(outcome.deleted).toEqual({
      keys: 3,
      orderMembers: 1,
      presenceFields: 1,
    })

    // The audited keyspace is gone…
    expect(await redis.get(EVENT_PREFIX + e.uri)).toBeNull()
    expect(await redis.get(extrasKey(DID, 'rk-1'))).toBeNull()
    expect(await redis.get(`${EXTRAS_PREFIX}${legacyUri}`)).toBeNull()
    expect(await redis.zCard(ORDER_KEY)).toBe(0)
    expect(await redis.hKeys(VENUE_PRESENCE_KEY)).toEqual([])

    // …and everything that outlives the cutover is not: the known-repos set
    // the backfill walk still serves from redis, and residual user data.
    expect(await redis.sCard(REPOS_KEY)).toBe(1)
    expect(await redis.get(`${KEY_PREFIX}:rsvp:${DID}:rk-1`)).not.toBeNull()

    // pg rows are untouched — the drop writes nothing to the database.
    const rows = await db.query<{ n: number }>(
      'select count(*)::int as n from events',
    )
    expect(rows.rows[0]?.n).toBe(1)
  })

  it('writes landing after the gate snapshot survive the drop', async () => {
    await seedSafeKeyspace()
    // A concurrent writer whose pg mirror is bounded or swallowed (venue
    // claim, cid write-back) can land redis-only state between the gate's
    // snapshot and the deletion. The drop must remove only the snapshot the
    // gate classified — late keys, index members, and presence fields all
    // wait for a future verified run. The sweep runs after the container
    // captures, so writes injected at scan-end land after every snapshot.
    const late = makeEvent('rk-late')
    const origScan = redis.scanIterator.bind(redis)
    let landed = false
    vi.spyOn(redis, 'scanIterator').mockImplementation((options) => {
      const iter = origScan(options)
      return (async function* () {
        yield* iter
        if (!landed) {
          landed = true
          await store.upsertEvents([late])
          await store.setVenuePresence('did:plc:late-venue', '{"v":1}')
        }
      })()
    })

    const outcome = await drop(true)
    expect(outcome.kind).toBe('dropped')
    if (outcome.kind !== 'dropped') return
    expect(outcome.plan.events).toBe(1)
    expect(outcome.plan.presenceFields).toBe(1)
    expect(await redis.get(EVENT_PREFIX + late.uri)).not.toBeNull()
    expect(await redis.zRange(ORDER_KEY, 0, -1)).toEqual([late.uri])
    expect(await redis.hKeys(VENUE_PRESENCE_KEY)).toEqual([
      'did:plc:late-venue',
    ])
  })

  it('drops an empty keyspace as a no-op with the singles planned', async () => {
    const outcome = await drop(true)
    expect(outcome.kind).toBe('dropped')
    if (outcome.kind !== 'dropped') return
    expect(outcome.plan).toEqual({
      events: 0,
      extras: 0,
      orderMembers: 0,
      presenceFields: 0,
    })
    expect(outcome.deleted).toEqual({
      keys: 0,
      orderMembers: 0,
      presenceFields: 0,
    })
  })
})
