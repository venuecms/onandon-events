import { beforeEach, describe, expect, it } from 'vitest'
import {
  deleteEvent,
  deletePostActivities,
  deletePostActivity,
  loadSocialActivity,
  trimStore,
  upsertEvents,
  upsertPostActivity,
  upsertRsvpActivity,
} from './store'
import type { VenueEvent } from './types'

const NOW = Date.parse('2026-10-04T12:00:00.000Z')
const ACTOR = 'did:plc:poster'

function makeEvent(overrides: Partial<VenueEvent> = {}): VenueEvent {
  const rkey = overrides.rkey ?? 'rk1'
  return {
    uri: `at://did:plc:test/community.lexicon.calendar.event/${rkey}`,
    did: 'did:plc:test',
    rkey,
    name: 'Event',
    createdAt: '2026-10-01T00:00:00.000Z',
    startsAt: '2026-10-10T20:00:00.000Z',
    locations: [],
    uris: [],
    tags: [],
    source: 'atproto',
    ...overrides,
  }
}

function postUpsert(
  overrides: Partial<Parameters<typeof upsertPostActivity>[0]> = {},
) {
  return upsertPostActivity(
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

beforeEach(() => {
  delete (globalThis as Record<string, unknown>)[
    '__venue_events_memory_store__'
  ]
})

describe('post activity (memory store)', () => {
  it('records a posted entry for an indexed event, with actor/rkey/text', async () => {
    await upsertEvents([makeEvent({ cid: 'c1' })])
    await postUpsert()
    const entries = await loadSocialActivity()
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
    expect(await loadSocialActivity()).toHaveLength(0)
  })

  it('replaces the member when the record is rewritten, instead of duplicating', async () => {
    await upsertEvents([makeEvent({ cid: 'c1' })])
    await postUpsert()
    await postUpsert({ text: 'edited!' })
    const social = (await loadSocialActivity()).filter((e) => e.actor === ACTOR)
    expect(social).toHaveLength(1)
    expect(social[0].text).toBe('edited!')
  })

  it('keeps one live posted member per (actor, event) — newest post wins', async () => {
    // The reader dedups to one item per (actor, event) anyway; extra
    // members would only consume log capacity (and let a post-spamming
    // actor evict everyone else's entries).
    await upsertEvents([makeEvent({ cid: 'c1' })])
    await postUpsert()
    await postUpsert({ rkey: 'post2', text: 'again!' })
    const social = (await loadSocialActivity()).filter((e) => e.actor === ACTOR)
    expect(social).toHaveLength(1)
    expect(social[0].rkey).toBe('post2')
  })

  it('keeps posts by one actor about different events apart', async () => {
    await upsertEvents([
      makeEvent({ cid: 'c1' }),
      makeEvent({ rkey: 'rk2', cid: 'c2' }),
    ])
    await postUpsert()
    await postUpsert({ rkey: 'post2', uri: makeEvent({ rkey: 'rk2' }).uri })
    const social = (await loadSocialActivity()).filter((e) => e.actor === ACTOR)
    expect(social).toHaveLength(2)
  })

  it('keeps a post and an RSVP by one actor apart', async () => {
    await upsertEvents([makeEvent({ cid: 'c1' })])
    await postUpsert()
    await upsertRsvpActivity(
      {
        actor: ACTOR,
        rkey: 'rsvp1',
        uri: makeEvent().uri,
        status: 'going',
        createdAt: '2026-10-02T00:00:00.000Z',
      },
      NOW,
    )
    const social = (await loadSocialActivity()).filter((e) => e.actor === ACTOR)
    expect(social.map((e) => e.kind).sort()).toEqual(['going', 'posted'])
  })

  it('clears the entry when the post record is deleted', async () => {
    await upsertEvents([makeEvent({ cid: 'c1' })])
    await postUpsert()
    await deletePostActivity(ACTOR, 'post1')
    expect(
      (await loadSocialActivity()).filter((e) => e.actor === ACTOR),
    ).toEqual([])
  })

  it('ignores a delete for a post that was never indexed', async () => {
    await upsertEvents([makeEvent({ cid: 'c1' })])
    await postUpsert()
    await deletePostActivity(ACTOR, 'unknown')
    expect(await loadSocialActivity()).toHaveLength(1)
  })

  it('removes posted members when their event is deleted', async () => {
    await upsertEvents([makeEvent({ cid: 'c1' })])
    await postUpsert()
    await deleteEvent(makeEvent().uri)
    expect(await loadSocialActivity()).toHaveLength(0)
  })

  it('clamps a future post createdAt to ingest time', async () => {
    await upsertEvents([makeEvent({ cid: 'c1' })])
    await postUpsert({ createdAt: '2030-01-01T00:00:00.000Z' })
    const social = (await loadSocialActivity()).filter((e) => e.actor === ACTOR)
    expect(social[0].at).toBe(new Date(NOW).toISOString())
  })

  it('ages posted entries out with the ingest horizon on trim', async () => {
    await upsertEvents([makeEvent({ cid: 'c1' })])
    await postUpsert({ createdAt: '2020-01-01T00:00:00.000Z' })
    expect(
      (await loadSocialActivity()).filter((e) => e.actor === ACTOR),
    ).toHaveLength(1)
    await trimStore(NOW)
    expect(
      (await loadSocialActivity()).filter((e) => e.actor === ACTOR),
    ).toEqual([])
  })

  it('applies concurrent writes for one record in call order', async () => {
    await upsertEvents([makeEvent({ cid: 'c1' })])
    // Fire without awaiting, like the replay loop does: the chain must keep
    // the delete after the upsert, or a removed post resurrects as a ghost.
    await Promise.all([postUpsert(), deletePostActivity(ACTOR, 'post1')])
    expect(
      (await loadSocialActivity()).filter((e) => e.actor === ACTOR),
    ).toEqual([])
  })
})

describe('batched post deletes (memory store)', () => {
  it('drops only the refs that were indexed, in one call', async () => {
    await upsertEvents([makeEvent({ cid: 'c1' })])
    await postUpsert()
    await postUpsert({ rkey: 'post2', text: 'again!' })
    await deletePostActivities([
      { actor: ACTOR, rkey: 'post1' },
      { actor: ACTOR, rkey: 'never-indexed' },
      { actor: 'did:plc:other', rkey: 'post1' },
    ])
    const social = (await loadSocialActivity()).filter((e) => e.actor === ACTOR)
    expect(social).toHaveLength(1)
    expect(social[0].rkey).toBe('post2')
  })

  it('is a no-op for an empty batch', async () => {
    await upsertEvents([makeEvent({ cid: 'c1' })])
    await postUpsert()
    await deletePostActivities([])
    expect(
      (await loadSocialActivity()).filter((e) => e.actor === ACTOR),
    ).toHaveLength(1)
  })
})
