import { beforeEach, describe, expect, it } from 'vitest'
import { makeTestEvent } from '../test/event.ts'
import { freshStore } from '../test/store-seams.ts'
import { usePgStore } from '../test/store-fixture.ts'
import type * as StoreModule from './store.ts'
import type { PostActivityUpsert } from './store.ts'
import type { DbClient } from '../db/migrations.ts'
import type { VenueEvent } from './types.ts'

// The social activity log, which stays in redis by design — bounded, hot and
// genuinely cache-shaped. Run against both of its legs (a client, and the
// in-process twin a dev box without redis gets), because the admission gate
// below is shared and production runs the redis one.
//
// The gate asks *Postgres* whether the quoted event is indexed (VEN-980). It
// used to ask redis, which after the write-path cutover no longer held event
// keys at all — so every post was judged unindexed and the log pruned itself
// empty on each sweep. Hence the PGlite fixtures: the events have to live
// where the gate looks.

const NOW = Date.parse('2026-10-04T12:00:00.000Z')
const ACTOR = 'did:plc:poster'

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

function postUpsert(overrides: Partial<PostActivityUpsert> = {}) {
  return store.upsertPostActivity(
    {
      actor: ACTOR,
      rkey: 'post1',
      uri: makeEvent().uri,
      text: 'come to this!',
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

describe.each(['memory', 'redis'] as const)('post activity (%s leg)', (leg) => {
  beforeEach(async () => {
    store = await freshStore(leg)
  })

  it('records a posted entry for an indexed event, with actor/rkey/text', async () => {
    await store.upsertEvents([makeEvent({ cid: 'c1' })])
    await postUpsert()
    const entries = await store.loadSocialActivity()
    expect(entries[0]).toEqual({
      kind: 'posted',
      uri: makeEvent().uri,
      actor: ACTOR,
      rkey: 'post1',
      text: 'come to this!',
      at: '2026-10-02T00:00:00.000Z',
    })
  })

  it('drops a post whose quoted event is not indexed', async () => {
    await postUpsert()
    expect(await store.loadSocialActivity()).toHaveLength(0)
  })

  it('drops a post whose quoted event is behind the ingest horizon', async () => {
    // The gate is the serving horizon, not mere row existence: an event the
    // trim has not reached yet is still not something the feed can join to.
    await store.upsertEvents([
      makeEvent({ cid: 'c1', startsAt: '2024-01-01T00:00:00.000Z' }),
    ])
    await postUpsert()
    expect(await store.loadSocialActivity()).toHaveLength(0)
  })

  it('replaces the member when the record is rewritten, instead of duplicating', async () => {
    await store.upsertEvents([makeEvent({ cid: 'c1' })])
    await postUpsert()
    await postUpsert({ text: 'edited!' })
    const social = (await store.loadSocialActivity()).filter(
      (e) => e.actor === ACTOR,
    )
    expect(social).toHaveLength(1)
    expect(social[0].text).toBe('edited!')
  })

  it('keeps one live posted member per (actor, event) — newest post wins', async () => {
    // The reader dedups to one item per (actor, event) anyway; extra
    // members would only consume log capacity (and let a post-spamming
    // actor evict everyone else's entries).
    await store.upsertEvents([makeEvent({ cid: 'c1' })])
    await postUpsert()
    await postUpsert({ rkey: 'post2', text: 'again!' })
    const social = (await store.loadSocialActivity()).filter(
      (e) => e.actor === ACTOR,
    )
    expect(social).toHaveLength(1)
    expect(social[0].rkey).toBe('post2')
  })

  it('keeps posts by one actor about different events apart', async () => {
    await store.upsertEvents([
      makeEvent({ cid: 'c1' }),
      makeEvent({ rkey: 'rk2', cid: 'c2' }),
    ])
    await postUpsert()
    await postUpsert({ rkey: 'post2', uri: makeEvent({ rkey: 'rk2' }).uri })
    const social = (await store.loadSocialActivity()).filter(
      (e) => e.actor === ACTOR,
    )
    expect(social).toHaveLength(2)
  })

  it('keeps a post and an RSVP by one actor apart', async () => {
    await store.upsertEvents([makeEvent({ cid: 'c1' })])
    await postUpsert()
    await store.upsertRsvpActivity(
      {
        actor: ACTOR,
        rkey: 'rsvp1',
        uri: makeEvent().uri,
        status: 'going',
        createdAt: '2026-10-02T00:00:00.000Z',
      },
      NOW,
    )
    const social = (await store.loadSocialActivity()).filter(
      (e) => e.actor === ACTOR,
    )
    expect(social.map((e) => e.kind).sort()).toEqual(['going', 'posted'])
  })

  it('clears the entry when the post record is deleted', async () => {
    await store.upsertEvents([makeEvent({ cid: 'c1' })])
    await postUpsert()
    await store.deletePostActivity(ACTOR, 'post1')
    expect(
      (await store.loadSocialActivity()).filter((e) => e.actor === ACTOR),
    ).toEqual([])
  })

  it('ignores a delete for a post that was never indexed', async () => {
    await store.upsertEvents([makeEvent({ cid: 'c1' })])
    await postUpsert()
    await store.deletePostActivity(ACTOR, 'unknown')
    expect(await store.loadSocialActivity()).toHaveLength(1)
  })

  it('removes posted members when their event is deleted', async () => {
    await store.upsertEvents([makeEvent({ cid: 'c1' })])
    await postUpsert()
    await store.deleteEvent(makeEvent().uri)
    expect(await store.loadSocialActivity()).toHaveLength(0)
  })

  it('clamps a future post createdAt to ingest time', async () => {
    await store.upsertEvents([makeEvent({ cid: 'c1' })])
    await postUpsert({ createdAt: '2030-01-01T00:00:00.000Z' })
    const social = (await store.loadSocialActivity()).filter(
      (e) => e.actor === ACTOR,
    )
    expect(social[0].at).toBe(new Date(NOW).toISOString())
  })

  it('ages posted entries out with the ingest horizon on trim', async () => {
    await store.upsertEvents([makeEvent({ cid: 'c1' })])
    await postUpsert({ createdAt: '2020-01-01T00:00:00.000Z' })
    expect(
      (await store.loadSocialActivity()).filter((e) => e.actor === ACTOR),
    ).toHaveLength(1)
    await store.trimStore(NOW)
    expect(
      (await store.loadSocialActivity()).filter((e) => e.actor === ACTOR),
    ).toEqual([])
  })

  it('prunes members whose event left the store behind their back', async () => {
    // The replay loop does not order a post write against its event's
    // removal, so a member can be stranded mid-sweep. It is invisible to
    // readers (joinActivity drops it) but occupies log capacity, so the
    // trim's prune pass bounds its life to one cron interval — asking
    // Postgres, now that the events live there.
    await store.upsertEvents([makeEvent({ cid: 'c1' })])
    await postUpsert()
    await db.query(`delete from events`)
    expect(await store.loadSocialActivity()).toHaveLength(1)
    await store.trimStore(NOW)
    expect(await store.loadSocialActivity()).toEqual([])
  })

  it('applies concurrent writes for one record in call order', async () => {
    await store.upsertEvents([makeEvent({ cid: 'c1' })])
    // Fire without awaiting, like the replay loop does: the chain must keep
    // the delete after the upsert, or a removed post resurrects as a ghost.
    await Promise.all([postUpsert(), store.deletePostActivity(ACTOR, 'post1')])
    expect(
      (await store.loadSocialActivity()).filter((e) => e.actor === ACTOR),
    ).toEqual([])
  })
})

describe.each(['memory', 'redis'] as const)(
  'batched post deletes (%s leg)',
  (leg) => {
    beforeEach(async () => {
      store = await freshStore(leg)
    })

    it('drops only the refs that were indexed, in one call', async () => {
      await store.upsertEvents([makeEvent({ cid: 'c1' })])
      await postUpsert()
      await postUpsert({ rkey: 'post2', text: 'again!' })
      await store.deletePostActivities([
        { actor: ACTOR, rkey: 'post1' },
        { actor: ACTOR, rkey: 'never-indexed' },
        { actor: 'did:plc:other', rkey: 'post1' },
      ])
      const social = (await store.loadSocialActivity()).filter(
        (e) => e.actor === ACTOR,
      )
      expect(social).toHaveLength(1)
      expect(social[0].rkey).toBe('post2')
    })

    it('is a no-op for an empty batch', async () => {
      await store.upsertEvents([makeEvent({ cid: 'c1' })])
      await postUpsert()
      await store.deletePostActivities([])
      expect(
        (await store.loadSocialActivity()).filter((e) => e.actor === ACTOR),
      ).toHaveLength(1)
    })
  },
)
