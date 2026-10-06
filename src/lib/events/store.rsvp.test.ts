import { beforeEach, describe, expect, it } from 'vitest'
import {
  deleteEvent,
  deleteRsvpActivity,
  loadSocialActivity,
  trimStore,
  upsertEvents,
  upsertRsvpActivity,
} from './store'
import type { VenueEvent } from './types'

const NOW = Date.parse('2026-10-04T12:00:00.000Z')
const ACTOR = 'did:plc:rsvper'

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

function rsvp(
  status: 'going' | 'interested' | 'notgoing',
  overrides: Partial<Parameters<typeof upsertRsvpActivity>[0]> = {},
) {
  return upsertRsvpActivity(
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

beforeEach(() => {
  delete (globalThis as Record<string, unknown>)[
    '__venue_events_memory_store__'
  ]
})

describe('rsvp activity (memory store)', () => {
  it('records a going entry for an indexed event, with the actor', async () => {
    await upsertEvents([makeEvent({ cid: 'c1' })])
    await rsvp('going')
    const entries = await loadSocialActivity()
    expect(entries[0]).toEqual({
      kind: 'going',
      uri: makeEvent().uri,
      actor: ACTOR,
      at: '2026-10-02T00:00:00.000Z',
    })
  })

  it('drops an RSVP whose event is not indexed', async () => {
    await rsvp('going')
    expect(await loadSocialActivity()).toHaveLength(0)
  })

  it('moves the entry on a going→interested flip instead of duplicating', async () => {
    await upsertEvents([makeEvent({ cid: 'c1' })])
    await rsvp('going')
    await rsvp('interested', { createdAt: '2026-10-03T00:00:00.000Z' })
    const social = (await loadSocialActivity()).filter((e) => e.actor === ACTOR)
    expect(social).toHaveLength(1)
    expect(social[0].kind).toBe('interested')
  })

  it('clears the entry on notgoing', async () => {
    await upsertEvents([makeEvent({ cid: 'c1' })])
    await rsvp('going')
    await rsvp('notgoing')
    expect(
      (await loadSocialActivity()).filter((e) => e.actor === ACTOR),
    ).toEqual([])
  })

  it('clears the entry when the RSVP record is deleted', async () => {
    await upsertEvents([makeEvent({ cid: 'c1' })])
    await rsvp('going')
    await deleteRsvpActivity(ACTOR, 'rsvp1')
    expect(
      (await loadSocialActivity()).filter((e) => e.actor === ACTOR),
    ).toEqual([])
  })

  it('drops the old subject when an RSVP record is retargeted', async () => {
    await upsertEvents([
      makeEvent({ cid: 'c1' }),
      makeEvent({ rkey: 'rk2', cid: 'c2' }),
    ])
    await rsvp('going')
    await rsvp('going', { uri: makeEvent({ rkey: 'rk2' }).uri })
    const social = (await loadSocialActivity()).filter((e) => e.actor === ACTOR)
    expect(social).toHaveLength(1)
    expect(social[0].uri).toBe(makeEvent({ rkey: 'rk2' }).uri)
  })

  it('removes social members when their event is deleted', async () => {
    await upsertEvents([makeEvent({ cid: 'c1' })])
    await rsvp('going')
    await deleteEvent(makeEvent().uri)
    expect(await loadSocialActivity()).toHaveLength(0)
  })

  it('clamps a future RSVP createdAt to ingest time', async () => {
    await upsertEvents([makeEvent({ cid: 'c1' })])
    await rsvp('going', { createdAt: '2030-01-01T00:00:00.000Z' })
    const social = (await loadSocialActivity()).filter((e) => e.actor === ACTOR)
    expect(social[0].at).toBe(new Date(NOW).toISOString())
  })

  it('ages RSVP entries out with the ingest horizon on trim', async () => {
    await upsertEvents([makeEvent({ cid: 'c1' })])
    await rsvp('going', { createdAt: '2020-01-01T00:00:00.000Z' })
    expect(
      (await loadSocialActivity()).filter((e) => e.actor === ACTOR),
    ).toHaveLength(1)
    await trimStore(NOW)
    expect(
      (await loadSocialActivity()).filter((e) => e.actor === ACTOR),
    ).toEqual([])
  })
})

describe('rsvp activity isolation and ordering (memory store)', () => {
  it('caps a flood of RSVPs at the log capacity, keeping the newest', async () => {
    await upsertEvents([makeEvent({ cid: 'c1' })])
    for (let i = 0; i < 520; i++) {
      await upsertRsvpActivity(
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
    const entries = await loadSocialActivity()
    expect(entries).toHaveLength(500)
    expect(entries[0].actor).toBe('did:plc:actor0')
  })

  it('applies concurrent writes for one record in call order', async () => {
    await upsertEvents([makeEvent({ cid: 'c1' })])
    // Fire without awaiting, like the replay loop does: the chain must keep
    // the delete after the upsert, or a removed RSVP resurrects as a ghost.
    await Promise.all([rsvp('going'), deleteRsvpActivity(ACTOR, 'rsvp1')])
    expect(
      (await loadSocialActivity()).filter((e) => e.actor === ACTOR),
    ).toEqual([])
  })
})

describe('loadSocialActivity (memory store)', () => {
  it('returns the whole log newest-first — scoping pages it, not the read', async () => {
    await upsertEvents([makeEvent({ cid: 'c1' })])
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
    const entries = await loadSocialActivity()
    expect(entries.map((e) => e.actor)).toEqual([
      'did:plc:c',
      'did:plc:b',
      'did:plc:a',
    ])
  })
})
