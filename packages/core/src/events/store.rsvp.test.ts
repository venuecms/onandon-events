import { beforeEach, describe, expect, it } from 'vitest'
import { makeTestEvent } from '../test/event.ts'
import { clearDbSeam } from '../test/pglite.ts'
import { freshStore } from '../test/store-seams.ts'
import { usePgStore } from '../test/store-fixture.ts'
import type * as StoreModule from './store.ts'
import type { RsvpActivityUpsert } from './store.ts'
import type { DbClient } from '../db/migrations.ts'
import type { VenueEvent } from './types.ts'

// RSVP entries in the social activity log — redis state (see
// store.posts.test.ts for the shared contract), gated on Postgres holding
// the subject event.

const NOW = Date.parse('2026-10-04T12:00:00.000Z')
const ACTOR = 'did:plc:rsvper'

let db: DbClient
let store: typeof StoreModule

function makeEvent(overrides: Partial<VenueEvent> = {}): VenueEvent {
  const rkey = overrides.rkey ?? 'rk1'
  return makeTestEvent('did:plc:test', rkey, {
    name: 'Event',
    startsAt: '2026-10-10T20:00:00.000Z',
    ...overrides,
  })
}

function rsvp(
  status: 'going' | 'interested' | 'notgoing',
  overrides: Partial<RsvpActivityUpsert> = {},
) {
  return store.upsertRsvpActivity(
    {
      actor: ACTOR,
      rkey: 'rsvp1',
      uri: makeEvent().uri,
      status,
      createdAt: '2026-10-02T00:00:00.000Z',
      ...overrides,
    },
    NOW,
  )
}

const pgStore = usePgStore({ nowMs: NOW })

beforeEach(() => {
  db = pgStore()
})

describe.each(['memory', 'redis'] as const)('rsvp activity (%s leg)', (leg) => {
  beforeEach(async () => {
    store = await freshStore(leg)
  })

  it('records a going entry for an indexed event, with the actor', async () => {
    await store.upsertEvents([makeEvent({ cid: 'c1' })])
    await rsvp('going')
    const entries = await store.loadSocialActivity()
    expect(entries[0]).toEqual({
      kind: 'going',
      uri: makeEvent().uri,
      actor: ACTOR,
      at: '2026-10-02T00:00:00.000Z',
    })
  })

  it('drops an RSVP whose event is not indexed', async () => {
    await rsvp('going')
    expect(await store.loadSocialActivity()).toHaveLength(0)
  })

  it('drops an RSVP whose event is behind the ingest horizon', async () => {
    await store.upsertEvents([
      makeEvent({ cid: 'c1', startsAt: '2024-01-01T00:00:00.000Z' }),
    ])
    await rsvp('going')
    expect(await store.loadSocialActivity()).toHaveLength(0)
  })

  it('moves the entry on a going→interested flip instead of duplicating', async () => {
    await store.upsertEvents([makeEvent({ cid: 'c1' })])
    await rsvp('going')
    await rsvp('interested', { createdAt: '2026-10-03T00:00:00.000Z' })
    const social = (await store.loadSocialActivity()).filter(
      (e) => e.actor === ACTOR,
    )
    expect(social).toHaveLength(1)
    expect(social[0].kind).toBe('interested')
  })

  it('clears the entry on notgoing', async () => {
    await store.upsertEvents([makeEvent({ cid: 'c1' })])
    await rsvp('going')
    await rsvp('notgoing')
    expect(
      (await store.loadSocialActivity()).filter((e) => e.actor === ACTOR),
    ).toEqual([])
  })

  it('clears the entry when the RSVP record is deleted', async () => {
    await store.upsertEvents([makeEvent({ cid: 'c1' })])
    await rsvp('going')
    await store.deleteRsvpActivity(ACTOR, 'rsvp1')
    expect(
      (await store.loadSocialActivity()).filter((e) => e.actor === ACTOR),
    ).toEqual([])
  })

  it('drops the old subject when an RSVP record is retargeted', async () => {
    await store.upsertEvents([
      makeEvent({ cid: 'c1' }),
      makeEvent({ rkey: 'rk2', cid: 'c2' }),
    ])
    await rsvp('going')
    await rsvp('going', { uri: makeEvent({ rkey: 'rk2' }).uri })
    const social = (await store.loadSocialActivity()).filter(
      (e) => e.actor === ACTOR,
    )
    expect(social).toHaveLength(1)
    expect(social[0].uri).toBe(makeEvent({ rkey: 'rk2' }).uri)
  })

  it('removes social members when their event is deleted', async () => {
    await store.upsertEvents([makeEvent({ cid: 'c1' })])
    await rsvp('going')
    await store.deleteEvent(makeEvent().uri)
    expect(await store.loadSocialActivity()).toHaveLength(0)
  })

  it('clamps a future RSVP createdAt to ingest time', async () => {
    await store.upsertEvents([makeEvent({ cid: 'c1' })])
    await rsvp('going', { createdAt: '2030-01-01T00:00:00.000Z' })
    const social = (await store.loadSocialActivity()).filter(
      (e) => e.actor === ACTOR,
    )
    expect(social[0].at).toBe(new Date(NOW).toISOString())
  })

  it('ages RSVP entries out with the ingest horizon on trim', async () => {
    await store.upsertEvents([makeEvent({ cid: 'c1' })])
    await rsvp('going', { createdAt: '2020-01-01T00:00:00.000Z' })
    expect(
      (await store.loadSocialActivity()).filter((e) => e.actor === ACTOR),
    ).toHaveLength(1)
    await store.trimStore(NOW)
    expect(
      (await store.loadSocialActivity()).filter((e) => e.actor === ACTOR),
    ).toEqual([])
  })
})

describe.each(['memory', 'redis'] as const)(
  'rsvp activity isolation and ordering (%s leg)',
  (leg) => {
    beforeEach(async () => {
      store = await freshStore(leg)
    })

    it('caps a flood of RSVPs at the log capacity, keeping the newest', async () => {
      await store.upsertEvents([makeEvent({ cid: 'c1' })])
      for (let i = 0; i < 520; i++) {
        await store.upsertRsvpActivity(
          {
            actor: `did:plc:actor${i}`,
            rkey: 'r1',
            uri: makeEvent().uri,
            status: 'going',
            createdAt: new Date(NOW - i * 1000).toISOString(),
          },
          NOW,
        )
      }
      const entries = await store.loadSocialActivity()
      expect(entries).toHaveLength(500)
      expect(entries[0].actor).toBe('did:plc:actor0')
    })

    it('applies concurrent writes for one record in call order', async () => {
      await store.upsertEvents([makeEvent({ cid: 'c1' })])
      // Fire without awaiting, like the replay loop does: the chain must keep
      // the delete after the upsert, or a removed RSVP resurrects as a ghost.
      await Promise.all([
        rsvp('going'),
        store.deleteRsvpActivity(ACTOR, 'rsvp1'),
      ])
      expect(
        (await store.loadSocialActivity()).filter((e) => e.actor === ACTOR),
      ).toEqual([])
    })
  },
)

describe.each(['memory', 'redis'] as const)(
  'loadSocialActivity (%s leg)',
  (leg) => {
    beforeEach(async () => {
      store = await freshStore(leg)
    })

    it('returns the whole log newest-first — scoping pages it, not the read', async () => {
      await store.upsertEvents([makeEvent({ cid: 'c1' })])
      await rsvp('going', {
        actor: 'did:plc:a',
        rkey: 'r1',
        createdAt: '2026-10-01T00:00:00.000Z',
      })
      await rsvp('going', {
        actor: 'did:plc:b',
        rkey: 'r2',
        createdAt: '2026-10-02T00:00:00.000Z',
      })
      await rsvp('going', {
        actor: 'did:plc:c',
        rkey: 'r3',
        createdAt: '2026-10-03T00:00:00.000Z',
      })
      const entries = await store.loadSocialActivity()
      expect(entries.map((e) => e.actor)).toEqual([
        'did:plc:c',
        'did:plc:b',
        'did:plc:a',
      ])
    })

    it('stays empty when the database is unreachable rather than guessing', async () => {
      // The admission gate is a pg read, so an outage must not quietly admit
      // (which would park unjoinable members) or quietly drop a write the
      // caller believed landed. It propagates, like every other store read.
      await db.query(`select 1`)
      clearDbSeam()
      await expect(rsvp('going')).rejects.toThrow()
    })
  },
)
